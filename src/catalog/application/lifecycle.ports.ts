// What was made of bytes, which isn't catalog's: processing keeps it
// (texts, trees of archives) and takes it away when asked, in the
// transaction of the one asking.
export abstract class DerivedContent {
  abstract drop(hashes: readonly string[]): Promise<void>;
}
