import enAccount from './locales/en/account';
import enAdmin from './locales/en/admin';
import enAuth from './locales/en/auth';
import enCommon from './locales/en/common';
import enConnect from './locales/en/connect';
import enConnections from './locales/en/connections';
import enConsent from './locales/en/consent';
import enCourses from './locales/en/courses';
import enDevice from './locales/en/device';
import enFile from './locales/en/file';
import enFiles from './locales/en/files';
import enPost from './locales/en/post';
import enPrivacy from './locales/en/privacy';
import enRuns from './locales/en/runs';
import enSearch from './locales/en/search';
import enShell from './locales/en/shell';
import enSources from './locales/en/sources';
import srAccount from './locales/sr-Latn/account';
import srAdmin from './locales/sr-Latn/admin';
import srAuth from './locales/sr-Latn/auth';
import srCommon from './locales/sr-Latn/common';
import srConnect from './locales/sr-Latn/connect';
import srConnections from './locales/sr-Latn/connections';
import srConsent from './locales/sr-Latn/consent';
import srCourses from './locales/sr-Latn/courses';
import srDevice from './locales/sr-Latn/device';
import srFile from './locales/sr-Latn/file';
import srFiles from './locales/sr-Latn/files';
import srPost from './locales/sr-Latn/post';
import srPrivacy from './locales/sr-Latn/privacy';
import srRuns from './locales/sr-Latn/runs';
import srSearch from './locales/sr-Latn/search';
import srShell from './locales/sr-Latn/shell';
import srSources from './locales/sr-Latn/sources';

// Every text the app shows, by language and namespace (one per area). The
// English files are the model: a translation has the same keys.
export const resources = {
  en: {
    common: enCommon,
    shell: enShell,
    auth: enAuth,
    device: enDevice,
    consent: enConsent,
    courses: enCourses,
    post: enPost,
    file: enFile,
    files: enFiles,
    runs: enRuns,
    search: enSearch,
    sources: enSources,
    connections: enConnections,
    connect: enConnect,
    account: enAccount,
    admin: enAdmin,
    privacy: enPrivacy,
  },
  'sr-Latn': {
    common: srCommon,
    shell: srShell,
    auth: srAuth,
    device: srDevice,
    consent: srConsent,
    courses: srCourses,
    post: srPost,
    file: srFile,
    files: srFiles,
    runs: srRuns,
    search: srSearch,
    sources: srSources,
    connections: srConnections,
    connect: srConnect,
    account: srAccount,
    admin: srAdmin,
    privacy: srPrivacy,
  },
};

export type Namespace = keyof typeof resources.en;
export const namespaces = Object.keys(resources.en) as Namespace[];
