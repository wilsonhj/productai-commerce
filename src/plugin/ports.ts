// Internal boundaries only. Never serialize a Plan, Workspace or Actor to a plugin client.
import type { Pool, PoolClient } from 'pg';
import type {
  Brief, CompareInput, Comparison, Evidence, Estimate, EstimateInput, Preview,
  PreviewInput, PublicSource, Research, scopes,
} from './contract.ts';
export type { Evidence } from './contract.ts';

export type Clock = () => number; // Epoch milliseconds for internal deadlines, ISO 8601 on the wire.
export type Host = 'claude' | 'chatgpt' | 'gemini' | 'grok' | 'rest';
export type Scope = typeof scopes[keyof typeof scopes];
export type Account = { tenant: string; subject: string };
export type Actor = Readonly<Account & {
  clientId: string; host: Host; scopes: readonly Scope[]; grantVersion: number;
}>;
export type HostPolicy = {
  revision: string;
  promotions: readonly Exclude<Host, 'gemini'>[];
  merchants: readonly string[];
};

export type PublicOperation = Preview['operations'][number];
export type Provider = PublicOperation['provider'];
// Stable public key joins a frozen action to exactly one SourceResult. Never use an upstream ID.
export type OperationSpec = Readonly<Omit<PublicOperation, 'fields'> & {
  key: string;
  fields: Readonly<PublicOperation['fields']>;
}>;
export type SetupLimits = Preview['setup'][number];
export type UsageLimits = {
  daily: Readonly<Record<Provider, number>>;
  setup: readonly SetupLimits[];
};
export type Plan = Readonly<{
  previewId: string; reviewUrl: string; version: string; expiresAt: number;
  actor: Actor; policyRevision: string; linkRevision: string;
  input: PreviewInput; item: Preview['item']; operations: readonly OperationSpec[];
  limits: UsageLimits;
  // For action follow_up, resolve fields.ref to the owned run and pending.optionId.
  // Verify the same product and readyAt before binding this private handle to version.
  followUp?: PendingClaim;
  // For every follow-up, recover the original atomic claim from the owned
  // chain of prior runs. Bind it privately to the plan, never to the MCP arguments.
  expectedClaim?: string;
}>;
export type PendingClaim = { optionId: string; checkId: string; readyAt: number };
export type SourceResult = PublicSource & { pending?: PendingClaim };
export type RunResult = {
  state: 'complete' | 'partial' | 'unavailable';
  summary: string; sources: SourceResult[];
};
export type OwnedRun = RunResult & { runId: string; previewId: string; input: PreviewInput; item: Preview['item'] };
export type SavedComparison = { comparisonId: string; input: CompareInput };
export type Workspace = { expiresAt: number; runs: OwnedRun[]; comparisons: SavedComparison[] };
export type Decision = Omit<Comparison, 'comparisonId'>;
export type SellerPair = readonly [Evidence, Evidence];
export type EstimateCosts = (pair: SellerPair, input: EstimateInput, now: number) => Estimate;
export type Decide = (workspace: Workspace, input: CompareInput, now: number) => Decision;
export type Summarize = (workspace: Workspace, comparisonId: string, now: number) => Brief;

export type ReviewOwner = (tenant: string, subject: string, previewId: string) => Promise<Actor>;
export type Activation = { winner: boolean; runId: string };
export type Debit = (tx: PoolClient) => Promise<boolean>;
export interface Store {
  // The production ledger issues and enforces deadlines on the same PostgreSQL clock.
  time?(): Promise<number>;
  owner: ReviewOwner;
  put(actor: Actor, plan: Plan): Promise<Preview>;
  inspect(actor: Actor, previewId: string): Promise<Plan>;
  activate(actor: Actor, previewId: string, version: string): Promise<Activation>;
  cancel(actor: Actor, previewId: string): Promise<void>;
  reserve(actor: Actor, runId: string, operationKey: string, debit: Debit): Promise<boolean>;
  finish(actor: Actor, runId: string, result: RunResult): Promise<void>;
  status(actor: Actor, previewId: string): Promise<Research>;
  workspace(actor: Actor): Promise<Workspace>;
  save(actor: Actor, comparison: SavedComparison): Promise<void>;
  disconnect(actor: Actor): Promise<void>;
  sweep(): Promise<void>;
}
export interface ReviewActions {
  inspect: Store['inspect'];
  spent?: Allowance['spent'];
  confirm(actor: Actor, previewId: string, version: string): Promise<Research>;
  cancel: Store['cancel'];
  // The deadline a new run would inherit, or null when it would start a workspace.
  // Not open means too little time remains to finish and read another run.
  workspace(actor: Actor): Promise<{ expiresAt: number; open: boolean } | null>;
}

export type Registration = { clientId: string; host: Host; scopes: readonly Scope[] };
export type OAuthClient = { issuer: string; clientId: string; clientSecret: string; redirectUri: string };
export type IdentityConfig = OAuthClient & {
  origin: string; clients: readonly Registration[]; members: readonly Account[];
  protectionKey: string; revocationSecret: string; maxTokenAgeSeconds: number; fetch?: typeof fetch; now?: Clock;
};
export type Login = { state: string; nonce: string; verifier: string };
export interface Identity {
  authenticate(request: Request): Promise<Actor>;
  metadata(request: Request): Response;
  active(actor: Actor): Promise<boolean>;
  challenge(request: Request): Response;
  // Use configured redirectUri and S256. Exchange validates state and OIDC nonce.
  authorizationUrl(login: Login): Promise<URL>;
  exchange(callback: URL, login: Login): Promise<Account>;
  // Authenticate issuer notice first. Revoke only the identified tenant, subject,
  // registered client and grant generation, then let the service disconnect that owner.
  revocation(request: Request): Promise<Actor>;
  revoke(actor: Actor): Promise<void>;
}
export interface Sessions {
  signIn(request: Request): Promise<Response>;
  callback(request: Request): Promise<Response>;
  reviewer(request: Request, previewId: string): Promise<Actor>;
  // Settings and linking use a signed-in browser bound to an authorized client.
  actor(request: Request): Promise<Actor>;
  // Session-bound form tokens. The handler also checks Origin and the reviewed version.
  csrf(request: Request): Promise<string>;
  verifyCsrf(request: Request, token: string): Promise<void>;
  terminate(actor: Actor): Promise<void>;
}

export type Profile = 'managed' | 'self-hosted';
export type Credentials = { perplexity?: string; axioms?: string };
export type Capability = { available: boolean; reason: string | null };
export type Capabilities = {
  revision: string; perplexity: Capability; axioms: Capability; simplycodes: Capability;
};
export type VaultConfig = { origin: string; mount: string; token: string; fetch?: typeof fetch };
export type Secret = { value: string; refreshToken?: string; expiresAt?: number; scopes?: string[] };
export interface Vault {
  put(path: string, secret: Secret): Promise<void>;
  get(path: string): Promise<Secret | null>;
  destroy(path: string): Promise<void>;
}
// The upstream OAuth registration is independent of the confidential browser client.
type ProviderClient = (OAuthClient & { tokenAuthMethod?: 'client_secret_basic'; resource?: never })
  | (Omit<OAuthClient, 'clientSecret'> & { tokenAuthMethod: 'none'; clientSecret?: never; resource: string });

export type ProviderSettings = {
  perplexityAllowed: boolean;
  axioms?: ProviderClient & { scopes: readonly string[]; merchantScopes: readonly string[] };
  operator?: Account & { credentials: Credentials };
};
export type LinkConfig = ProviderSettings & {
  promotions?: HostPolicy['promotions']; // No merchant authorization without an explicit host grant.
  pool: Pool; profile: Profile; origin: string; now?: Clock; fetch?: typeof fetch;
};
export interface Links {
  assertDispatch(actor: Actor, runId: string, plan: Plan, provider: Provider): Promise<void>;
  settings(request: Request): Promise<Response>;
  capabilities(actor: Actor): Promise<Capabilities>;
  open(actor: Actor, plan: Plan): Promise<Credentials>;
  unlink(actor: Actor): Promise<void>;
}

export interface AuthorizedIO {
  // Match the exact method, destination and body or MCP action to the frozen
  // operation. Reserve its key (or a bounded setup ordinal) before each send.
  // No redirects or retries. A credential is available only to its approved provider.
  fetch: typeof fetch;
  credential(provider: 'perplexity' | 'axioms' | 'simplycodes'): string | undefined;
}
export interface Allowance {
  authorize(actor: Actor, runId: string, plan: Plan, credentials: Credentials): AuthorizedIO;
  // Sources whose daily limit leaves no room for one more check today.
  spent?(actor: Actor, plan: Plan): Promise<Provider[]>;
}
export interface Market {
  plan(input: PreviewInput): OperationSpec[];
  read(plan: Plan, io: AuthorizedIO): Promise<SourceResult[]>;
}
export interface Claims {
  plan(actor: Actor, input: PreviewInput): OperationSpec[];
  read(plan: Plan, io: AuthorizedIO): Promise<SourceResult[]>;
}
export type RunDependencies = {
  store: Store; identity: Pick<Identity, 'active'>; links: Pick<Links, 'capabilities' | 'open'>;
  market: Market; claims: Claims; now: Clock; policy: HostPolicy; limits: UsageLimits;
  origin: string; id: () => string; allowance: Allowance; decide: Decide; summarize: Summarize;
};

export type ServiceConfig = {
  profile: Profile; origin: string; databaseUrl: string; trustedProxy: string;
  identity: IdentityConfig; vault: VaultConfig; providers: ProviderSettings;
  policy: HostPolicy; limits: UsageLimits;
};
export type ServiceDependencies = { pool: Pool; now: Clock; id: () => string; fetch: typeof fetch };
