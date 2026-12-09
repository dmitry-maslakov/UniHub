import type { RunContext, RunItem } from '@app/plugin-sdk';
import type { CanvasApi } from './canvas-api.js';
import type {
  Assignment,
  CanvasFile,
  Folder,
  Module,
  ModuleItem,
  Page,
  Tab,
  Topic,
} from './canvas.types.js';
import { DownloadFailedError, visible } from './errors.js';
import { linked } from './module-links.js';
import {
  announcementItem,
  assignmentItem,
  fileItem,
  folderPath,
  moduleItem,
  pageItem,
  tabItem,
  type Keys,
  type TabName,
} from './records.js';
import type { Site } from './site.js';

// One course as the token's user sees it, sent as a tree under the course:
// a tab for each of what the connector reads, and under it what that tab
// lists. Each tab is a scope of its own, which says Complete when its list
// went through, so a thing gone from it is closed, and a tab Canvas refuses
// (Fail) closes what it had. A tab that is hidden is not read at all, and
// so is not confirmed: what hung from it goes with the course's Complete. A
// hidden tab only keeps the pages or the files from being listed
// (canvas-lms checks it there and nowhere else), so the pages and files the
// modules link to are read one by one either way, and hang from the
// modules' tab.
//
// A file is sent once, from the first place that has it: its tab's listing,
// then the announcement it is attached to (a scope of its own, so an
// attachment taken off goes), then the modules that link it. An attachment
// is never sent without its announcement.
export class CourseWalk {
  private readonly path: string;
  // pages sent, by the url name the modules link them by
  private readonly pages = new Set<string>();
  private readonly files = new Set<number>();
  // folder id → path, of the folders this account may list; null for the
  // ones whose files aren't sent
  private readonly folders = new Map<number, string | null>();

  constructor(
    private readonly api: CanvasApi,
    private readonly run: RunContext,
    private readonly keys: Keys,
    private readonly site: Site,
    private readonly course: number,
  ) {
    this.path = `/api/v1/courses/${course}`;
  }

  async read() {
    const tabs = await this.api.list<Tab>(`${this.path}/tabs`);
    const shown = new Set(
      tabs.filter((tab) => !tab.hidden).map((tab) => tab.id),
    );
    const pages = shown.has('pages');
    const files = shown.has('files');
    const walked: TabName[] = [
      'modules',
      'announcements',
      ...(pages ? (['pages'] as const) : []),
      'assignments',
      ...(files ? (['files'] as const) : []),
    ];
    await this.run.upsert(
      ...walked.map((name) => tabItem(this.keys, this.course, name)),
    );

    const topics = await this.tab('announcements', () => this.listTopics());
    if (pages) await this.tab('pages', () => this.listPages());
    await this.tab('assignments', () => this.listAssignments());
    if (files) await this.tab('files', () => this.listFiles());
    for (const topic of topics ?? [])
      await this.run.scope(this.keys.topic(topic.id), () =>
        this.send(topic.attachments ?? [], this.keys.topic(topic.id)),
      );
    // last, one scope for the listing and for the pages and files it links
    // to: its Complete is said only when both went through
    await this.tab('modules', async () =>
      this.sendLinked(await this.listModules()),
    );
  }

  private tab<T>(name: TabName, list: () => Promise<T>) {
    return this.run.scope(this.tabKey(name), list);
  }

  private tabKey(name: TabName) {
    return this.keys.tab(this.course, name);
  }

  // the modules, and what they link to; listed without their items'
  // content_details, in which Canvas gives an item's dates as they are for
  // the token's user
  private async listModules() {
    const modules = await this.api.list<Module>(
      `${this.path}/modules?include[]=items`,
    );
    for (const module of modules)
      module.items ??= await this.api.list<ModuleItem>(
        `${this.path}/modules/${module.id}/items`,
      );
    await this.run.upsert(
      ...modules.map((module) =>
        moduleItem(this.keys, this.site, this.course, module),
      ),
    );
    return modules.flatMap((module) => module.items ?? []);
  }

  // Not /announcements, which gives only the last 14 days
  private async listTopics() {
    const topics = await this.api.list<Topic>(
      `${this.path}/discussion_topics?only_announcements=true`,
    );
    await this.run.upsert(
      ...topics.map((topic) => announcementItem(this.keys, this.course, topic)),
    );
    return topics;
  }

  private async listPages() {
    const pages = await this.api.list<Page>(
      `${this.path}/pages?include[]=body`,
    );
    await this.sendPages(pages, this.tabKey('pages'));
  }

  private async listAssignments() {
    const all = await this.api.list<Assignment>(`${this.path}/assignments`);
    await this.run.upsert(
      ...all.map((one) => assignmentItem(this.keys, this.course, one)),
    );
  }

  // the folders give the files their paths
  private async listFiles() {
    for (const folder of await this.api.list<Folder>(`${this.path}/folders`))
      this.folders.set(folder.id, folderPath(folder.full_name));
    const files = await this.api.list<CanvasFile>(`${this.path}/files`);
    await this.send(files, this.tabKey('files'));
  }

  // The pages and files the modules link to that nothing sent yet, one by
  // one. One Canvas refuses is not there for this user: not sent, and
  // closed by the scope's Complete if it was.
  private async sendLinked(items: ModuleItem[]) {
    const parent = this.tabKey('modules');
    for (const name of linked(items, 'Page', 'page_url')) {
      if (this.pages.has(name)) continue;
      const page = await visible(
        this.api.get<Page>(`${this.path}/pages/${encodeURIComponent(name)}`),
      );
      if (page) await this.sendPages([page], parent);
    }
    for (const id of linked(items, 'File', 'content_id')) {
      if (this.files.has(id)) continue;
      const file = await visible(
        this.api.get<CanvasFile>(`${this.path}/files/${id}`),
      );
      if (file) await this.send([file], parent);
    }
  }

  private async sendPages(pages: Page[], parent: string) {
    const fresh = pages.filter((page) => !this.pages.has(page.url));
    for (const page of fresh) this.pages.add(page.url);
    await this.run.upsert(
      ...fresh.map((page) => pageItem(this.keys, parent, page)),
    );
  }

  // Files of the course, once each. A file whose folder is the course
  // card's picture is not sent. The bytes of one Canvas gave a download for
  // go to the hub only if it has none for that file's content id; a
  // download that fails is that file's failure alone, tried again the next
  // run.
  private async send(files: CanvasFile[], parent: string) {
    const fresh = files.filter(
      (file) =>
        !this.files.has(file.id) && this.folders.get(file.folder_id) !== null,
    );
    const items: RunItem[] = [];
    const downloads = new Map<string, string>();
    for (const file of fresh) {
      this.files.add(file.id);
      const item = fileItem(this.keys, this.site, this.course, file, {
        parent,
        path: this.folders.get(file.folder_id) ?? undefined,
      });
      items.push(item);
      if (item.contentId) downloads.set(item.key, file.url);
    }
    await this.run.upsert(...items.filter((item) => !item.contentId));
    for (const item of items.filter((item) => item.contentId)) {
      try {
        await this.run.content(item, () =>
          this.api.download(downloads.get(item.key)!),
        );
      } catch (error) {
        if (!(error instanceof DownloadFailedError)) throw error;
        await this.run.fail(item.key, 'down', { message: error.message });
      }
    }
  }
}
