export default {
  status: {
    queued: 'Waiting to start',
    running: 'Reading',
    succeeded: 'Up to date',
    partial: 'Read in part',
    failed: 'Failed',
    cancelled: 'Stopped',
  },
  progress: {
    withEstimate:
      '{{upserts}} of about {{expected}} records read, {{blobs}} files downloaded',
    plain: '{{upserts}} records read, {{blobs}} files downloaded so far',
    aria: 'Progress of the run',
  },
  firstRun: 'First read',
  failed: {
    auth: 'The source refused your sign-in. Connect it again.',
    not_found: 'The source says it has nothing there.',
    forbidden: 'The source says you may not read this.',
    rate_limited: 'The source asked us to slow down. It tries again later.',
    down: 'The source is not answering. It tries again later.',
    other: 'The run failed.',
    reconnect: 'Connect again',
  },
  partial: 'Some of it could not be read.',
  retryAfter: 'Next try after {{when}}',
  history: {
    title: 'Recent runs',
    aria: 'Recent runs of this connection',
    empty: 'No runs yet.',
    loading: 'Loading runs',
    trigger: {
      schedule: 'Scheduled',
      manual: 'Started by you',
      connector: 'Started by the connector',
      configure: 'After connecting',
      user: 'Your change',
    },
  },
};
