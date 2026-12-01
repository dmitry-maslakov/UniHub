import type { Instance, Secret } from '@app/kernel';

// Users' own accounts of a portal, beyond the shared one the plugin's
// settings give (README, Portal accounts): a connector names the
// AccountLinks it takes in its decorator (the hub refuses any other at
// startup), and linking one asks it whose a credential is.

// what a user gave the hub to act as them on the portal
export interface Credential {
  kind: 'token';
  token: Secret;
  // the site the token is of, for a portal with instances (HasInstances),
  // the one place the token may go; for one linked before credentials
  // carried it, the site the hub gave its account since, and none until
  // then, which is the connector's configuredInstance()
  url?: Instance;
}

// whose a credential is, as the portal knows them
export interface PortalUser {
  // the portal's own id for the user, never a name or an email
  id: string;
  // when the credential stops working; null if it doesn't, or the portal
  // won't say
  expiresAt: Date | null;
}

// What a connector that takes links does when a user links an account.
export interface IdentifiesAccounts {
  // Whose the credential is, asked of the portal as them. Rejects with
  // CredentialRejectedError when the portal doesn't take it, and with
  // TokensNotAllowedError when the site lets no app take a pasted token;
  // any other failure is taken for the portal being away or not the
  // portal at all. Stop when `signal` aborts.
  // The credential stays a Secret until it goes into a request: never in an
  // error, a log or what this answers.
  identify(credential: Credential, signal: AbortSignal): Promise<PortalUser>;
}

// A course a user asks for by an address (link mode requests): its id,
// the portal's, the one its records carry, the same for everyone asking
// for it; the name it's shown by till its first run sends its own; and
// where it is.
export interface RequestedCourse {
  externalId: string;
  name: string;
  url: string;
}

// What a connector that takes requests (links: ['requests']) does when a
// user asks for a course: turns what they typed into the course, or
// throws InvalidAddressError. Pure and quick: no request to the portal,
// whose run finds out whether it's there. One address asked for twice, in
// any of its spellings, is the same course.
export interface TakesRequests {
  address(input: string): RequestedCourse;
}
