import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { AccountChanges } from "#/components/account-changes";
import { LiveButton } from "#/components/live-button";
import { RelativeTime } from "#/components/time";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { ConfirmDialog } from "#/components/workspace/confirm-dialog";
import { isAdminRole, useMyRole, useWorkspace } from "#/components/workspace/context";
import { Notice } from "#/components/workspace/notice";
import type { ConnectionActionInput } from "#/lib/connection-input";
import {
	CLOUDFLARE_SCAN_DOCS,
	type CloudflareScanView,
	type ConnectionKind,
	type ConnectionView,
	changeConnections,
	getConnections,
	MAX_CONNECTIONS,
	MAX_NAME,
} from "#/lib/connections";
import { formatDateTime } from "#/lib/dates";
import { fieldError } from "#/lib/field-error";
import { formatNumber } from "#/lib/numbers";

/** Everything this screen says, in one place, so it can be translated without hunting for it. */
const TEXT = {
	title: "Connections",
	empty: "Nothing connected yet.",
	emptyHint: "Connect a Cloudflare account or a GitHub repository, and Guard starts reading.",
	emptyHintMember:
		"Only an owner or admin can connect a Cloudflare account or a GitHub repository. Ask one of them to connect one, and Guard starts reading.",
	missing: "Page not found",
	missingHint: "Check the address, or go back to your workspace.",
	connectCloudflare: "Connect a Cloudflare account",
	connectGithub: "Connect a GitHub repository",
	notSetUp: "This server is not set up to keep tokens, so nothing can be connected.",
	notSetUpFix:
		"Whoever runs it sets SECRETS_KEY, a random 32-byte key. See docs/self-hosting.md in Guard's repository.",
	full: (max: string) => `A workspace can have up to ${max} connections.`,
	kind: { cloudflare: "Cloudflare account", github: "GitHub repository" } satisfies Record<
		ConnectionKind,
		string
	>,
	token: (hint: string) => `Token …${hint}`,
	neverScanned: "Not scanned yet.",
	scanned: (when: string) => `Last scan ${when}`,
	next: (when: string) => `Next scan ${when}`,
	openFindings: (count: number, formatted: string) =>
		count === 1 ? `${formatted} open finding` : `${formatted} open findings`,
	outcome: {
		ok: "The last scan went well.",
		okUnchecked: "The last scan ran, but did not check everything:",
		unauthorized:
			"Needs attention: the token was refused. It may have been revoked or have expired.",
		forbidden: "Needs attention: the token lacks a permission it needs.",
		not_found:
			"Needs attention: the account or repository was not found, or the token cannot see it.",
		rate_limited: "The service was limiting requests. Guard tries again within the hour.",
		unavailable: "The service could not be reached. Guard tries again within the hour.",
		invalid_response: "The service answered in a way Guard does not understand.",
		unreadable:
			"Needs attention: Guard can no longer open the stored token, as when the server's SECRETS_KEY was replaced.",
		zones_unseen:
			"Needs attention: Cloudflare sent no insight about this account's zones, so open findings about them stay open. Dismiss the ones you have fixed. If there should be more, the token may lack a permission.",
		unrecorded:
			"The last scan ran, but what it found could not be saved. Guard tries again within the hour, and once a day if that fails too.",
	} satisfies Record<string, string>,
	fix: {
		cloudflare:
			"Replace it with a token that has Account › Security Center Insights › Read on this account, and Zone › Security Center Insights › Read and Zone › Analytics › Read on all its zones.",
		github: "Replace it with a token for this repository that has Contents: Read-only.",
	} satisfies Record<ConnectionKind, string>,
	trafficProblem: {
		forbidden:
			"Traffic: the token cannot read it. Replace the token with one that also has Zone › Analytics › Read on all zones.",
		unauthorized: "Traffic: Cloudflare refused the token.",
		not_found: "Traffic: Cloudflare did not show the zones to the token.",
		rate_limited: "Traffic: Cloudflare was limiting requests. Guard tries again within the hour.",
		unavailable: "Traffic: Cloudflare could not be reached. Guard tries again within the hour.",
		invalid_response: "Traffic: Cloudflare answered in a way Guard does not understand.",
	} satisfies Record<string, string>,
	tokensProblem: {
		forbidden:
			"API tokens: Account API Tokens › Read is missing, so this check is off. Add it to the token to see API tokens that never expire or are no longer used.",
		unauthorized: "API tokens: Cloudflare refused the token, so this check is off.",
		other:
			"API tokens: the list could not be read this time. Findings about them stay as they were until the next scan.",
	},
	lockfilesProblem: {
		none: "Dependencies: no lockfile was found, so no package of this repository was checked. Guard reads package-lock.json, npm-shrinkwrap.json, pnpm-lock.yaml and bun.lock.",
		unsupported:
			"Dependencies: this repository has a lockfile Guard does not read yet (such as yarn.lock or bun.lockb), so its packages were not checked. Guard reads package-lock.json, npm-shrinkwrap.json, pnpm-lock.yaml and bun.lock.",
		unread:
			"Dependencies: a lockfile was too large or could not be read, so its packages were not checked. Findings about it stay as they were.",
		partial:
			"Dependencies: GitHub listed only part of this repository's files, so some lockfiles may not have been checked.",
	},
	dnssecProblem: {
		forbidden:
			"DNSSEC: Zone › DNS › Read is missing, so this check is off. Add it to the token to see zones whose DNSSEC is off or half set up.",
		unauthorized: "DNSSEC: Cloudflare refused the token, so this check is off.",
		partial:
			"DNSSEC: Guard could not read every zone, as when Zone › DNS › Read covers only some. Findings about those zones stay as they were.",
		other:
			"DNSSEC: the zones could not be read this time. Findings about them stay as they were until the next scan.",
	},
	scanNow: "Scan now",
	enableImpact: "Enable credential impact reports",
	disableImpact: "Disable credential impact reports",
	scanning: "Scanning…",
	replaceToken: "Replace token",
	remove: "Remove",
	removeTitle: (name: string) => `Remove ${name}?`,
	removeBody:
		"Its token is deleted, and so are the findings and scans from it. Guard reads from it no more. You can connect it again later.",
	removed: (name: string) => `${name} removed`,
	scanDone: (found: string, added: string, resolved: string) =>
		`Scan done: ${found} found, ${added} new, ${resolved} closed.`,
	scanFailed: "The scan did not work. See the connection for why.",
	scanZonesUnseen: "The scan ran, but saw nothing about the zones. See the connection for why.",
	cloudflareScan: {
		completed:
			"Cloudflare scanned the account first, so fixes made since its last look are included.",
		running:
			"Cloudflare's own scan was still running, so a recent fix may not show yet. Scan again in a few minutes: Guard waits for that scan instead of starting another.",
		needs_permission:
			"Scan now unavailable: needs Account › Security Center Insights › Edit. Cloudflare would not let this token start its own scan, so Guard read the insights as Cloudflare last left them, which can be days old.",
		quota_spent:
			"Cloudflare allows 5 scans of an account in 24 hours, and they are used. Guard read the insights as Cloudflare last left them.",
		failed:
			"Cloudflare's own scan could not be started, so Guard read the insights as Cloudflare last left them.",
		unconfirmed:
			"Guard asked Cloudflare to scan the account but could not see how it went, so a recent fix may not show yet. Scan again in a few minutes: Guard waits for a scan that is running instead of starting another.",
		left: (available: string, limit: string) =>
			`${available} of ${limit} Cloudflare scans left for the next 24 hours.`,
		nextAt: (when: string) => `The next can start ${when}.`,
		howTo: "How to allow it",
	} satisfies Record<CloudflareScanView["state"], string> & Record<string, unknown>,
	firstScanUnrecorded:
		"Its scan ran, but what it found could not be saved. Guard tries again within the hour.",
	cancel: "Cancel",
	cloudflare: {
		heading: "Connect a Cloudflare account",
		steps:
			"Create an account API token with three permissions, all read: Account › Security Center Insights › Read for this account, and, for all zones of this account, Zone › Security Center Insights › Read and Zone › Analytics › Read. Without the second, Cloudflare gives only the account's own insights, and none about its domains; without the third, Guard cannot count what the WAF and bots did. With read permissions Guard only reads. One permission is optional: Account › Security Center Insights › Edit instead of Read lets “Scan now” start Cloudflare's own scan. It also lets the token archive findings and turn Cloudflare's automatic scans on or off; Guard does neither.",
		optional:
			"Three more read permissions are optional, for the Protection page, all for all zones: Zone › WAF › Read (custom, managed and rate limiting rules), Zone › Bot Management › Read (Bot Fight Mode) and Zone › Zone Settings › Read (Under Attack mode). Without them Protection says which one is missing. One more is optional, for the account: Account › Account API Tokens › Read, so Guard can say when one of its API tokens never expires or is no longer used. And one on all zones: Zone › DNS › Read, so Guard can say when a zone's DNSSEC is off or half set up. And one more for the account: Account › Audit Logs › Read, so Guard can show what changed in it.",
		tokenPage: "Create an account API token",
		profilePage: "or a user API token",
		accountId: "Account id",
		accountIdHint:
			"32 characters, in the dashboard's address and at the foot of an account's overview.",
	},
	github: {
		heading: "Connect a GitHub repository",
		steps:
			"Create a fine-grained personal access token for this one repository, with Contents set to Read-only. GitHub adds Metadata (read-only) itself. Guard asks for nothing more and only reads the lockfiles.",
		tokenPage: "Create a fine-grained token",
		repository: "Repository",
		repositoryHint: "owner/name, or the repository's github.com address.",
	},
	tokenLabel: "Token",
	tokenHint: "Sealed before it is stored. Guard shows only its last four characters, ever.",
	nameLabel: "Name (optional)",
	nameHint: "What this is called here. It defaults to the account id or the repository.",
	check: "Check and connect",
	checking: "Checking…",
	connected: "Connected.",
	replaceHeading: (name: string) => `New token for ${name}`,
	replaceSave: "Check and replace",
	replaced: "Token replaced.",
};

const NEEDS_ATTENTION = new Set([
	"unauthorized",
	"forbidden",
	"not_found",
	"unreadable",
	"zones_unseen",
]);

export const Route = createFileRoute("/$workspace/connections")({
	head: () => ({ meta: [{ title: `${TEXT.title} · Gateweave Guard` }] }),
	loader: async ({ params }) => {
		const page = await getConnections({ data: params.workspace });
		if (!page) throw notFound();
		return page;
	},
	component: ConnectionsPage,
	notFoundComponent: () => <Notice title={TEXT.missing}>{TEXT.missingHint}</Notice>,
});

function ConnectionsPage() {
	const { sealingProblem, connections } = Route.useLoaderData();
	const canManage = isAdminRole(useMyRole());
	const [form, setForm] = useState<ConnectionKind | null>(null);
	const canConnect = canManage && sealingProblem === null && connections.length < MAX_CONNECTIONS;

	const connectButtons = canConnect && (
		<div className="flex flex-wrap justify-center gap-2">
			<Button variant="outline" onClick={() => setForm("cloudflare")}>
				{TEXT.connectCloudflare}
			</Button>
			<Button variant="outline" onClick={() => setForm("github")}>
				{TEXT.connectGithub}
			</Button>
		</div>
	);

	return (
		<div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6">
			<h1 className="text-xl font-semibold tracking-tight">{TEXT.title}</h1>
			{sealingProblem !== null && (
				<div className="space-y-1 rounded-lg border p-4 text-sm" role="status">
					<p className="font-medium">{TEXT.notSetUp}</p>
					<p className="text-muted-foreground">{sealingProblem}</p>
					<p className="text-muted-foreground">{TEXT.notSetUpFix}</p>
				</div>
			)}
			{canManage && connections.length >= MAX_CONNECTIONS && (
				<p className="text-sm text-muted-foreground">{TEXT.full(formatNumber(MAX_CONNECTIONS))}</p>
			)}
			{form && canConnect && <ConnectForm kind={form} onDone={() => setForm(null)} />}
			{connections.length === 0 ? (
				<Notice title={TEXT.empty} action={!form && connectButtons}>
					{canManage ? TEXT.emptyHint : TEXT.emptyHintMember}
				</Notice>
			) : (
				<>
					<ul className="divide-y rounded-lg border">
						{connections.map((connection) => (
							<ConnectionRow key={connection.id} connection={connection} canManage={canManage} />
						))}
					</ul>
					{!form && connectButtons}
				</>
			)}
		</div>
	);
}

function ConnectionRow({
	connection,
	canManage,
}: {
	connection: ConnectionView;
	canManage: boolean;
}) {
	const { slug } = useWorkspace();
	const router = useRouter();
	const [scanning, setScanning] = useState(false);
	const [replacing, setReplacing] = useState(false);
	const [removing, setRemoving] = useState(false);
	const [changingImpact, setChangingImpact] = useState(false);
	const outcome = connection.lastScanOutcome;
	const attention = outcome !== null && NEEDS_ATTENTION.has(outcome);
	const trafficOutcome = connection.trafficOutcome;
	const trafficProblem =
		trafficOutcome !== null && trafficOutcome !== "ok"
			? ((TEXT.trafficProblem as Record<string, string>)[trafficOutcome] ??
				TEXT.trafficProblem.invalid_response)
			: null;
	const tokensOutcome = connection.tokensOutcome;
	const tokensProblem =
		tokensOutcome === null || tokensOutcome === "ok"
			? null
			: tokensOutcome === "forbidden" || tokensOutcome === "unauthorized"
				? TEXT.tokensProblem[tokensOutcome]
				: TEXT.tokensProblem.other;
	const dnssecOutcome = connection.dnssecOutcome;
	const dnssecProblem =
		dnssecOutcome === null || dnssecOutcome === "ok"
			? null
			: dnssecOutcome === "forbidden" ||
					dnssecOutcome === "unauthorized" ||
					dnssecOutcome === "partial"
				? TEXT.dnssecProblem[dnssecOutcome]
				: TEXT.dnssecProblem.other;
	const lockfilesOutcome = connection.lockfilesOutcome;
	const lockfilesProblem =
		lockfilesOutcome === "none" ||
		lockfilesOutcome === "unsupported" ||
		lockfilesOutcome === "unread" ||
		lockfilesOutcome === "partial"
			? TEXT.lockfilesProblem[lockfilesOutcome]
			: null;
	const outcomeText =
		outcome === null
			? TEXT.neverScanned
			: outcome === "ok" && lockfilesProblem
				? TEXT.outcome.okUnchecked
				: ((TEXT.outcome as Record<string, string>)[outcome] ?? TEXT.outcome.invalid_response);

	// The toast that says so leaves by itself, so the way to allow it also stays on the card.
	const [needsPermission, setNeedsPermission] = useState(false);

	async function scanNow() {
		setScanning(true);
		const result = await changeConnections(slug, { action: "scan", id: connection.id });
		setScanning(false);
		if (result.ok) setNeedsPermission(result.scan?.cloudflareScan?.state === "needs_permission");
		if (!result.ok) toast.error(result.error);
		else if (result.scan && result.scan.outcome === "ok") {
			toast.success(
				TEXT.scanDone(
					formatNumber(result.scan.found),
					formatNumber(result.scan.added),
					formatNumber(result.scan.resolved),
				),
				cloudflareScanNote(result.scan.cloudflareScan),
			);
		} else {
			toast.error(
				result.scan?.outcome === "zones_unseen" ? TEXT.scanZonesUnseen : TEXT.scanFailed,
				cloudflareScanNote(result.scan?.cloudflareScan),
			);
		}
		await router.invalidate();
	}

	async function toggleCredentialImpact() {
		setChangingImpact(true);
		const result = await changeConnections(slug, {
			action: "credential-impact",
			id: connection.id,
			enabled: connection.credentialImpact === "off",
		});
		setChangingImpact(false);
		if (!result.ok) toast.error(result.error);
		await router.invalidate();
	}

	return (
		<li className="space-y-3 p-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 space-y-1">
					<p className="wrap-anywhere font-medium">{connection.name}</p>
					<p className="text-sm text-muted-foreground">
						{TEXT.kind[connection.kind]} ·{" "}
						<span className="font-mono wrap-anywhere">{connection.target}</span> ·{" "}
						{TEXT.token(connection.tokenHint)}
					</p>
				</div>
				{canManage && (
					<div className="flex flex-wrap gap-2">
						<LiveButton variant="outline" size="sm" onClick={scanNow} disabled={scanning}>
							{scanning ? TEXT.scanning : TEXT.scanNow}
						</LiveButton>
						{connection.credentialImpact && (
							<LiveButton
								variant="outline"
								size="sm"
								onClick={toggleCredentialImpact}
								disabled={changingImpact}
							>
								{connection.credentialImpact === "on" ? TEXT.disableImpact : TEXT.enableImpact}
							</LiveButton>
						)}
						<Button variant="outline" size="sm" onClick={() => setReplacing(!replacing)}>
							{TEXT.replaceToken}
						</Button>
						<Button variant="outline" size="sm" onClick={() => setRemoving(true)}>
							{TEXT.remove}
						</Button>
					</div>
				)}
			</div>
			<div className="space-y-1 text-sm">
				{needsPermission && (
					<p className="text-muted-foreground">
						{TEXT.cloudflareScan.needs_permission}{" "}
						<ExternalLink href={CLOUDFLARE_SCAN_DOCS}>{TEXT.cloudflareScan.howTo}</ExternalLink>
					</p>
				)}
				<p className={attention ? "font-medium text-destructive" : "text-muted-foreground"}>
					{outcomeText}
					{attention && canManage && ` ${TEXT.fix[connection.kind]}`}
				</p>
				{trafficProblem && (
					<p
						className={
							trafficOutcome === "forbidden" || trafficOutcome === "unauthorized"
								? "font-medium text-destructive"
								: "text-muted-foreground"
						}
					>
						{trafficProblem}
					</p>
				)}
				{lockfilesProblem && <p className="font-medium">{lockfilesProblem}</p>}
				{tokensProblem && <p className="text-muted-foreground">{tokensProblem}</p>}
				{dnssecProblem && <p className="text-muted-foreground">{dnssecProblem}</p>}
				<p className="text-muted-foreground">
					{connection.lastScanAt !== null && (
						<>
							<RelativeTime at={connection.lastScanAt} words={TEXT.scanned} /> ·{" "}
						</>
					)}
					<RelativeTime at={connection.nextScanAt} words={TEXT.next} />
					{" · "}
					<Link to="/$workspace/findings" params={{ workspace: slug }} className="underline">
						{TEXT.openFindings(connection.openFindings, formatNumber(connection.openFindings))}
					</Link>
				</p>
			</div>
			{connection.accountChanges && <AccountChanges view={connection.accountChanges} />}
			{replacing && canManage && (
				<TokenForm
					heading={TEXT.replaceHeading(connection.name)}
					submitLabel={TEXT.replaceSave}
					kind={connection.kind}
					fields={null}
					toAction={(token) => ({ action: "replace-token", id: connection.id, token })}
					successMessage={TEXT.replaced}
					onDone={() => setReplacing(false)}
				/>
			)}
			{removing && (
				<ConfirmDialog
					title={TEXT.removeTitle(connection.name)}
					confirmLabel={TEXT.remove}
					onClose={() => setRemoving(false)}
					onConfirm={async () => {
						const result = await changeConnections(slug, { action: "remove", id: connection.id });
						if (result.ok) toast.success(TEXT.removed(connection.name));
						else toast.error(result.error);
						await router.invalidate();
					}}
				>
					{TEXT.removeBody}
				</ConfirmDialog>
			)}
		</li>
	);
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
	return (
		<a href={href} target="_blank" rel="noreferrer noopener" className="underline">
			{children}
		</a>
	);
}

function ConnectForm({ kind, onDone }: { kind: ConnectionKind; onDone: () => void }) {
	const [first, setFirst] = useState("");
	const [name, setName] = useState("");
	const cloudflare = kind === "cloudflare";
	return (
		<TokenForm
			heading={cloudflare ? TEXT.cloudflare.heading : TEXT.github.heading}
			submitLabel={TEXT.check}
			kind={kind}
			fields={
				<>
					<div className="space-y-1.5">
						<Label htmlFor="connect-target">
							{cloudflare ? TEXT.cloudflare.accountId : TEXT.github.repository}
						</Label>
						<Input
							id="connect-target"
							value={first}
							onChange={(event) => setFirst(event.target.value)}
							required
							autoComplete="off"
							spellCheck={false}
							className="font-mono"
							placeholder={cloudflare ? "023e105f4ecef8ad9ca31a8372d0c353" : "owner/name"}
						/>
						<p className="text-xs text-muted-foreground">
							{cloudflare ? TEXT.cloudflare.accountIdHint : TEXT.github.repositoryHint}
						</p>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="connect-name">{TEXT.nameLabel}</Label>
						<Input
							id="connect-name"
							value={name}
							onChange={(event) => setName(event.target.value)}
							maxLength={MAX_NAME}
							autoComplete="off"
						/>
						<p className="text-xs text-muted-foreground">{TEXT.nameHint}</p>
					</div>
				</>
			}
			toAction={(token) =>
				cloudflare
					? { action: "connect-cloudflare", accountId: first, token, name }
					: { action: "connect-github", repository: first, token, name }
			}
			successMessage={TEXT.connected}
			onDone={onDone}
		/>
	);
}

/** A form that takes a token, checks it with the server and says why when it is refused. */
function TokenForm({
	heading,
	submitLabel,
	kind,
	fields,
	toAction,
	successMessage,
	onDone,
}: {
	heading: string;
	submitLabel: string;
	kind: ConnectionKind;
	fields: ReactNode;
	toAction: (token: string) => ConnectionActionInput;
	successMessage: string;
	onDone: () => void;
}) {
	const { slug } = useWorkspace();
	const router = useRouter();
	const [token, setToken] = useState("");
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const cloudflare = kind === "cloudflare";

	async function submit(event: FormEvent) {
		event.preventDefault();
		setPending(true);
		setError(null);
		const result = await changeConnections(slug, toAction(token));
		setPending(false);
		if (!result.ok) {
			setError(result.error);
			return;
		}
		// The token has been sealed; nothing of it stays in the page.
		setToken("");
		toast.success(successMessage);
		if (result.scanState === "unrecorded") toast.error(TEXT.firstScanUnrecorded);
		await router.invalidate();
		onDone();
	}

	return (
		<form onSubmit={submit} className="space-y-4 rounded-lg border p-4">
			<h2 className="text-base font-semibold">{heading}</h2>
			<p className="text-sm text-muted-foreground">
				{cloudflare ? TEXT.cloudflare.steps : TEXT.github.steps}{" "}
				{cloudflare ? (
					<>
						<ExternalLink href="https://dash.cloudflare.com/?to=/:account/api-tokens">
							{TEXT.cloudflare.tokenPage}
						</ExternalLink>{" "}
						(
						<ExternalLink href="https://dash.cloudflare.com/profile/api-tokens">
							{TEXT.cloudflare.profilePage}
						</ExternalLink>
						).
					</>
				) : (
					<ExternalLink href="https://github.com/settings/personal-access-tokens/new">
						{TEXT.github.tokenPage}
					</ExternalLink>
				)}
			</p>
			{cloudflare && <p className="text-sm text-muted-foreground">{TEXT.cloudflare.optional}</p>}
			{fields}
			<div className="space-y-1.5">
				<Label htmlFor="connect-token">{TEXT.tokenLabel}</Label>
				<Input
					id="connect-token"
					{...fieldError(error, "connect-error")}
					type="password"
					value={token}
					onChange={(event) => setToken(event.target.value)}
					required
					autoComplete="off"
					spellCheck={false}
					className="font-mono"
				/>
				<p className="text-xs text-muted-foreground">{TEXT.tokenHint}</p>
			</div>
			{error && (
				<p id="connect-error" role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
			<div className="flex gap-2">
				<LiveButton type="submit" disabled={pending}>
					{pending ? TEXT.checking : submitLabel}
				</LiveButton>
				<LiveButton type="button" variant="outline" onClick={onDone} disabled={pending}>
					{TEXT.cancel}
				</LiveButton>
			</div>
		</form>
	);
}

/** What a toast after "Scan now" adds about Cloudflare's own scan, for a Cloudflare account. */
function cloudflareScanNote(scan: CloudflareScanView | undefined) {
	if (!scan) return undefined;
	const words = TEXT.cloudflareScan;
	const quota = scan.quota;
	let left = "";
	if (quota && quota.available > 0) {
		left = words.left(formatNumber(quota.available), formatNumber(quota.limit));
	} else if (quota?.nextAt) {
		left = words.nextAt(formatDateTime(Date.parse(quota.nextAt)));
	}
	return {
		description: [words[scan.state], left].filter(Boolean).join(" "),
		duration: 12_000,
		...(scan.state === "needs_permission" && {
			action: {
				label: words.howTo,
				onClick: () => window.open(CLOUDFLARE_SCAN_DOCS, "_blank", "noopener,noreferrer"),
			},
		}),
	};
}
