import { createFileRoute, Link, notFound, useLocation, useRouter } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { ChevronRight, ListFilter, Search } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { findingCount, sitePreview } from "#/components/findings-summary";
import { LiveButton } from "#/components/live-button";
import { RelativeTime, ShortDate } from "#/components/time";
import { Button } from "#/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "#/components/ui/dialog";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { isAdminRole, useMyRole, useWorkspace } from "#/components/workspace/context";
import { useFocusReturn } from "#/components/workspace/focus-return";
import { Notice } from "#/components/workspace/notice";
import {
	changeFindings,
	FINDINGS_PER_PAGE,
	FindingFilters,
	type FindingGroupView,
	type FindingSeverity,
	type FindingSource,
	type FindingStatus,
	type FindingView,
	getFindings,
	MAX_DISMISS_REASON,
	MAX_FINDINGS_SEARCH,
	SEVERITIES,
	SOURCES,
	STATUSES,
} from "#/lib/connections";
import { fieldError } from "#/lib/field-error";
import { FINDINGS_SEEN_EVENT, isNewSince } from "#/lib/new-findings";
import { notChecked } from "#/lib/not-checked";
import { formatNumber } from "#/lib/numbers";
import { requiredText } from "#/lib/server-input";
import { safeTrackHref, type TrackStatusView } from "#/lib/track";
import { cn } from "#/lib/utils";

/** Everything this screen says, in one place, so it can be translated without hunting for it. */
const TEXT = {
	title: "Findings",
	latestScan: (when: string) => `Last scan ${when}`,
	noScans: "No scans yet",
	empty: "No findings yet.",
	hint: "Connect a Cloudflare account or a GitHub repository to start.",
	hintMember:
		"Ask an owner or admin of this workspace to connect a Cloudflare account or a GitHub repository.",
	toConnections: "Connections",
	missing: "Page not found",
	missingHint: "Check the address, or go back to your workspace.",
	noOpen: "No open findings.",
	noOpenHint: "Everything Guard reads from your connections is in order.",
	notChecked: (count: number) =>
		count === 1
			? "1 connection was not fully checked."
			: `${formatNumber(count)} connections were not fully checked.`,
	noMatch: "No findings match.",
	noMatchHint: "Try other words or filters.",
	filters: "Filters",
	filter: "Filter",
	clear: "Clear all",
	severity: "Severity",
	source: "Source",
	status: "Status",
	any: "Any",
	severities: {
		critical: "Critical",
		high: "High",
		moderate: "Moderate",
		low: "Low",
		unknown: "Unknown",
	} satisfies Record<FindingSeverity, string>,
	sources: {
		cloudflare: "Cloudflare",
		dependency: "Dependencies",
		"credential-incident": "Credential incidents",
	} satisfies Record<FindingSource, string>,
	statuses: { open: "Open", resolved: "Resolved", dismissed: "Dismissed" } satisfies Record<
		FindingStatus,
		string
	>,
	showing: (first: string, last: string, total: string) => `Showing ${first}–${last} of ${total}`,
	pages: "Pages",
	previous: "Previous",
	next: "Next",
	page: (page: string) => `Page ${page}`,
	firstSeen: (when: string) => `First seen ${when}`,
	lastSeen: (when: string) => `Last seen ${when}`,
	connection: (name: string) => `From ${name}`,
	fixedIn: (version: string) => `Fixed in ${version}`,
	noFix: "No fix is known for every version installed.",
	cloudflareRemediation: "Cloudflare guidance",
	guardRemediation: "Guard guidance",
	genericRemediation: "Guidance",
	receivedKey: "Cloudflare sent this translation key",
	openIn: {
		cloudflare: "Open in Cloudflare",
		dependency: "Read the advisory",
		"credential-incident": "Open the Track incident",
	} satisfies Record<FindingSource, string>,
	dismiss: "Dismiss",
	dismissTitle: "Dismiss this finding?",
	dismissBody:
		"It stays out of the open list, whatever later scans see, until someone un-dismisses it. Say why, so the next person knows.",
	reasonLabel: "Reason",
	reasonHint: (max: string) => `Up to ${max} characters.`,
	cancel: "Cancel",
	dismissed: "Finding dismissed.",
	undismiss: "Un-dismiss",
	undismissed: "Finding is back in the list.",
	dismissedWhy: (reason: string) => `Dismissed: ${reason}`,
	resolvedNote: "No longer seen by Guard.",
	new: "New",
	newHint: "Raised since you last opened Findings",
	fileInTrack: "File in Track",
	filing: "Filing in Track…",
	openInTrack: (key: string) => `Open ${key} in Track`,
	openInTrackNoKey: "Open in Track",
	proposed: "Proposed in Track, waiting for a person",
	askFix: "Ask Agents for a fix",
	fixAsked:
		"Agents was asked for a fix. Its trigger in Track takes it from there, and the pull request shows on the Track issue.",
	filed: (key: string) => `Filed as ${key} in Track.`,
	filedProposed: "Proposed in Track. A person there has to accept it first.",
	fixSent: "Agents asked. Its trigger takes it from there.",
	fixWaiting: "Track keeps the label as a proposal for a person to accept first.",
	search: "Search",
	searchHint: "Title, site or kind",
	searchGo: "Search",
	sites: (count: string) => `${count} sites`,
	sitesList: "Sites with this finding",
	connectTrackMember: "Ask an admin to connect Gateweave Track to file findings there.",
	connectTrackAdmin: "Connect Gateweave Track to file findings there.",
	toTrackSettings: "Settings",
};

// The last sighting of a finding can be older than a scan that found nothing.
// Only send the time and a count to the page, without the connection details or token hints.
const getScanState = createServerFn({ method: "GET" })
	.validator(requiredText)
	.handler(async ({ data: slug }) => {
		const { currentMember } = await import("#/server/access");
		const member = await currentMember(slug);
		if (!member) return null;
		const { db } = await import("#/server/auth");
		const { schema } = await import("#/server/db");
		const { eq } = await import("drizzle-orm");
		const { connection } = schema;
		const rows = await db
			.select({
				lastScanAt: connection.lastScanAt,
				lastScanOutcome: connection.lastScanOutcome,
				trafficOutcome: connection.trafficOutcome,
				tokensOutcome: connection.tokensOutcome,
				dnssecOutcome: connection.dnssecOutcome,
				lockfilesOutcome: connection.lockfilesOutcome,
			})
			.from(connection)
			.where(eq(connection.organizationId, member.membership.workspaceId))
			.all();
		const times = rows.flatMap((row) => row.lastScanAt?.getTime() ?? []);
		return {
			lastScanAt: times.length > 0 ? Math.max(...times) : null,
			notChecked: rows.filter((row) => notChecked(row).length > 0).length,
		};
	});

export const Route = createFileRoute("/$workspace/findings")({
	head: () => ({ meta: [{ title: `${TEXT.title} · Gateweave Guard` }] }),
	validateSearch: FindingFilters,
	loaderDeps: ({ search }) => ({ filters: search }),
	loader: async ({ params, deps }) => {
		const [page, scans] = await Promise.all([
			getFindings({ data: { slug: params.workspace, filters: deps.filters } }),
			getScanState({ data: params.workspace }),
		]);
		if (!page || !scans) throw notFound();
		return { ...page, ...scans };
	},
	component: FindingsPage,
	notFoundComponent: () => <Notice title={TEXT.missing}>{TEXT.missingHint}</Notice>,
});

/**
 * After one finding changed, only this page's data is read again: the workspace around it and the
 * other pages' data did not change, and reading them made the press wait longer.
 */
function reloadFindings(router: ReturnType<typeof useRouter>) {
	return router.invalidate({ filter: (match) => match.routeId === Route.id });
}

const remediationLabel = (source: FindingView["remediationSource"]) =>
	`${
		source === "guard"
			? TEXT.guardRemediation
			: source === "cloudflare"
				? TEXT.cloudflareRemediation
				: TEXT.genericRemediation
	}:`;

const SEVERITY_STYLE: Record<FindingSeverity, string> = {
	critical: "bg-red-700 text-white dark:bg-red-400 dark:text-zinc-950",
	high: "bg-destructive/15 text-red-800 dark:text-red-300",
	moderate: "bg-amber-500/15 text-amber-800 dark:text-amber-400",
	low: "bg-muted text-foreground",
	unknown: "bg-muted text-foreground",
};

function FindingsPage() {
	const page = Route.useLoaderData();
	const { slug } = useWorkspace();
	// Only owners and admins can connect: the others are told whom to ask.
	const canManageEmpty = isAdminRole(useMyRole());
	const filters = Route.useSearch();
	const navigate = Route.useNavigate();
	// What was new when this page opened stays marked while it is open, through filters and
	// dismissals. Leaving and coming back starts from what was seen by then.
	const [seenAt] = useState(page.seenAt);
	const [filtersOpen, setFiltersOpen] = useState(false);
	const hash = useLocation({ select: (location) => location.hash });

	// Client-side navigation can reach a hash after the browser tried to reveal it.
	useEffect(() => {
		if (!hash.startsWith("finding-")) return;
		const target = document.getElementById(hash);
		if (!target) return;
		const group = target.closest("details");
		if (group) group.open = true;
		target.scrollIntoView({ block: "nearest" });
	}, [hash]);

	// Opening Findings is what clears the badge. It is said once the page is on screen, not in the
	// loader, which also runs when a link is only hovered.
	// biome-ignore lint/correctness/useExhaustiveDependencies: once per opening, by design.
	useEffect(() => {
		void changeFindings(slug, { action: "seen", at: page.loadedAt }).then((result) => {
			if (result.ok) window.dispatchEvent(new Event(FINDINGS_SEEN_EVENT));
		});
	}, []);

	// The search can change without the field: with Ctrl K, a link or Back.
	// Not when the page opens: somebody may have typed in it before React took over.
	const searchField = useRef<HTMLInputElement>(null);
	const shownSearch = useRef(filters.q);
	useEffect(() => {
		if (shownSearch.current === filters.q) return;
		shownSearch.current = filters.q;
		if (searchField.current) searchField.current.value = filters.q ?? "";
	}, [filters.q]);

	if (!page.hasConnections) {
		return (
			<div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6">
				<h1 className="text-xl font-semibold tracking-tight">{TEXT.title}</h1>
				<Notice
					title={TEXT.empty}
					action={
						<Button asChild variant="outline">
							<Link to="/$workspace/connections" params={{ workspace: slug }}>
								{TEXT.toConnections}
							</Link>
						</Button>
					}
				>
					{canManageEmpty ? TEXT.hint : TEXT.hintMember}
				</Notice>
			</div>
		);
	}

	const status = filters.status ?? "open";
	const selected = [filters.severity, filters.source, status !== "open"].filter(Boolean).length;
	const filtered = selected > 0 || !!filters.q;
	const count = findingCount(page.total, page.members);
	const pageNumber = page.page;
	const first = (pageNumber - 1) * FINDINGS_PER_PAGE + 1;
	const last = (pageNumber - 1) * FINDINGS_PER_PAGE + page.groups.length;
	const hasPrevious = pageNumber > 1;
	const hasNext = last < page.total;
	const searchPage = (page: number) => (page > 1 ? page : undefined);
	return (
		<div className="mx-auto max-w-4xl space-y-4 px-4 py-6 sm:px-6 sm:py-10">
			<header className="flex flex-wrap items-baseline justify-between gap-2">
				<h1 className="text-xl font-semibold tracking-tight">{TEXT.title}</h1>
				<p className="text-xs text-muted-foreground">
					{page.lastScanAt === null ? (
						TEXT.noScans
					) : (
						<RelativeTime at={page.lastScanAt} words={TEXT.latestScan} />
					)}
				</p>
			</header>
			<form
				className="flex flex-col gap-3 lg:flex-row lg:items-end lg:gap-4"
				aria-label={TEXT.filters}
				onSubmit={(event) => {
					event.preventDefault();
					const q = new FormData(event.currentTarget).get("q");
					void navigate({
						search: (prev) => ({
							...prev,
							q: typeof q === "string" && q.trim() ? q.trim() : undefined,
							page: undefined,
						}),
					});
				}}
			>
				<div className="min-w-0 flex-1 space-y-1.5">
					<Label className="sr-only sm:not-sr-only" htmlFor="filter-search">
						{TEXT.search}
					</Label>
					<div className="flex gap-2">
						<Input
							ref={searchField}
							id="filter-search"
							name="q"
							type="search"
							defaultValue={filters.q ?? ""}
							placeholder={TEXT.searchHint}
							maxLength={MAX_FINDINGS_SEARCH}
							autoComplete="off"
							className="min-w-0 flex-1"
						/>
						<Button
							type="submit"
							variant="outline"
							size="sm"
							className="size-9 p-0 sm:w-auto sm:px-3"
						>
							<Search aria-hidden className="sm:hidden" />
							<span className="sr-only sm:not-sr-only">{TEXT.searchGo}</span>
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="h-9 md:hidden"
							aria-controls="finding-filters"
							aria-expanded={filtersOpen}
							onClick={() => setFiltersOpen((open) => !open)}
						>
							<ListFilter aria-hidden />
							{TEXT.filter}
							{selected > 0 && (
								<span className="rounded bg-primary px-1.5 text-primary-foreground">
									{formatNumber(selected)}
								</span>
							)}
						</Button>
					</div>
				</div>
				<div
					id="finding-filters"
					className={cn(
						"flex-wrap items-end gap-3 md:flex lg:gap-4",
						filtersOpen ? "flex" : "hidden",
					)}
				>
					<Filter
						label={TEXT.severity}
						value={filters.severity ?? ""}
						options={SEVERITIES.map((value) => [value, TEXT.severities[value]])}
						onChange={(value) =>
							navigate({
								search: (prev) => ({
									...prev,
									severity: (value || undefined) as FindingSeverity | undefined,
									page: undefined,
								}),
							})
						}
					/>
					<Filter
						label={TEXT.source}
						value={filters.source ?? ""}
						options={SOURCES.map((value) => [value, TEXT.sources[value]])}
						onChange={(value) =>
							navigate({
								search: (prev) => ({
									...prev,
									source: (value || undefined) as FindingSource | undefined,
									page: undefined,
								}),
							})
						}
					/>
					<Filter
						label={TEXT.status}
						value={status}
						options={STATUSES.map((value) => [value, TEXT.statuses[value]])}
						anyLabel={null}
						onChange={(value) =>
							navigate({
								search: (prev) => ({ ...prev, status: value as FindingStatus, page: undefined }),
							})
						}
					/>
				</div>
			</form>
			<div className="flex flex-wrap items-center justify-between gap-2 text-sm">
				<p role="status" className="text-muted-foreground">
					{page.total > page.groups.length
						? TEXT.showing(formatNumber(first), formatNumber(last), count)
						: count}
				</p>
				{filtered && (
					<Button
						type="button"
						variant="link"
						className="h-auto p-0 text-sm"
						onClick={() => {
							if (searchField.current) {
								searchField.current.value = "";
								searchField.current.focus();
							}
							void navigate({ search: {} });
						}}
					>
						{TEXT.clear}
					</Button>
				)}
			</div>
			{page.groups.length === 0 ? (
				<Notice
					title={status === "open" && !filtered ? TEXT.noOpen : TEXT.noMatch}
					action={
						status === "open" && !filtered && page.notChecked > 0 ? (
							<Button asChild variant="outline">
								<Link to="/$workspace/connections" params={{ workspace: slug }}>
									{TEXT.toConnections}
								</Link>
							</Button>
						) : undefined
					}
				>
					{status !== "open" || filtered
						? TEXT.noMatchHint
						: page.notChecked > 0
							? TEXT.notChecked(page.notChecked)
							: TEXT.noOpenHint}
				</Notice>
			) : (
				<>
					{!page.track.configured && !page.track.sourceMode && status === "open" && (
						<ConnectTrackLine />
					)}
					<ul className="divide-y rounded-lg border">
						{page.groups.map((group) =>
							group.members.length === 1 && group.members[0] ? (
								<FindingRow
									key={group.members[0].id}
									finding={group.members[0]}
									isNew={isNewSince(group.members[0], seenAt)}
									track={page.track}
								/>
							) : (
								<GroupedFindingRow
									key={group.key}
									group={group}
									seenAt={seenAt}
									track={page.track}
								/>
							),
						)}
					</ul>
					{(hasPrevious || hasNext) && (
						<nav aria-label={TEXT.pages} className="flex items-center justify-between text-sm">
							{hasPrevious ? (
								<Link
									to="/$workspace/findings"
									params={{ workspace: slug }}
									search={(prev) => ({ ...prev, page: searchPage(pageNumber - 1) })}
									className="underline underline-offset-2"
								>
									{TEXT.previous}
								</Link>
							) : (
								<span />
							)}
							<span className="text-muted-foreground">{TEXT.page(formatNumber(pageNumber))}</span>
							{hasNext ? (
								<Link
									to="/$workspace/findings"
									params={{ workspace: slug }}
									search={(prev) => ({ ...prev, page: pageNumber + 1 })}
									className="underline underline-offset-2"
								>
									{TEXT.next}
								</Link>
							) : (
								<span />
							)}
						</nav>
					)}
				</>
			)}
		</div>
	);
}

function NewBadge() {
	return (
		<span
			title={TEXT.newHint}
			className="rounded bg-primary px-1.5 py-0.5 text-xs font-medium text-primary-foreground"
		>
			{TEXT.new}
		</span>
	);
}

function FindingHeading({
	finding,
	isNew,
	sites,
}: {
	finding: FindingView;
	isNew: boolean;
	sites?: number;
}) {
	return (
		<span className="flex flex-wrap items-center gap-x-2 gap-y-1">
			<span
				className={cn(
					"rounded px-1.5 py-0.5 text-xs font-medium",
					SEVERITY_STYLE[finding.severity],
				)}
			>
				{TEXT.severities[finding.severity]}
			</span>
			{isNew && <NewBadge />}
			<span className="order-last w-full wrap-anywhere font-medium sm:order-none sm:w-auto">
				{finding.title}
			</span>
			{sites && (
				<span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground">
					{TEXT.sites(formatNumber(sites))}
				</span>
			)}
		</span>
	);
}

function Guidance({ finding }: { finding: FindingView }) {
	return (
		<>
			{finding.siteNote && <p className="wrap-anywhere text-sm">{finding.siteNote}</p>}
			{finding.remediation && (
				<p className="wrap-anywhere text-sm">
					<span className="font-medium">{remediationLabel(finding.remediationSource)}</span>{" "}
					{finding.remediation}
				</p>
			)}
			{finding.remediationKey && (
				<p className="wrap-anywhere text-xs text-muted-foreground">
					{TEXT.receivedKey}: <code className="font-mono">{finding.remediationKey}</code>
				</p>
			)}
		</>
	);
}

/** A group shares its title and severity. Advice can still vary by site. */
function GroupedFindingRow({
	group,
	seenAt,
	track,
}: {
	group: FindingGroupView;
	seenAt: number;
	track: TrackStatusView;
}) {
	const [first] = group.members;
	if (!first) return null;
	const anyNew = group.members.some((member) => isNewSince(member, seenAt));
	const sharedConnection = group.members.every(
		(member) => member.connectionId === first.connectionId,
	);
	const sharedAdvice = group.members.every(
		(member) =>
			member.remediation === first.remediation &&
			member.remediationSource === first.remediationSource &&
			member.remediationKey === first.remediationKey &&
			member.siteNote === first.siteNote,
	);
	return (
		<li>
			<details className="group/details">
				<summary className="flex cursor-pointer list-none items-start gap-2 rounded-md p-4 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
					<span className="min-w-0 flex-1 space-y-1">
						<FindingHeading finding={first} isNew={anyNew} sites={group.members.length} />
						<span className="block wrap-anywhere text-sm text-muted-foreground group-open/details:hidden">
							{sitePreview(group.members)}
						</span>
					</span>
					<ChevronRight
						aria-hidden
						className="size-5 shrink-0 text-muted-foreground transition-transform group-open/details:rotate-90 motion-reduce:transition-none"
					/>
				</summary>
				{sharedConnection && (
					<p className="wrap-anywhere px-4 pb-2 text-xs text-muted-foreground">
						{TEXT.connection(first.connectionName)}
					</p>
				)}
				{sharedAdvice && (first.remediation || first.remediationKey) && (
					<div className="space-y-1 px-4 pb-3">
						<Guidance finding={first} />
					</div>
				)}
				<ul aria-label={TEXT.sitesList} className="mx-4 divide-y border-t">
					{group.members.map((member) => (
						<FindingRow
							key={member.id}
							finding={member}
							isNew={isNewSince(member, seenAt)}
							track={track}
							group={{ sharedAdvice, sharedConnection }}
						/>
					))}
				</ul>
			</details>
		</li>
	);
}

function Filter({
	label,
	value,
	options,
	onChange,
	anyLabel = TEXT.any,
}: {
	label: string;
	value: string;
	options: (readonly [string, string])[];
	onChange: (value: string) => void;
	anyLabel?: string | null;
}) {
	const id = `filter-${label}`;
	return (
		<div className="space-y-1.5">
			<Label htmlFor={id}>{label}</Label>
			<select
				id={id}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				className="flex h-9 rounded-md border border-input bg-background px-3 py-1 text-base shadow-sm md:text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
			>
				{anyLabel !== null && <option value="">{anyLabel}</option>}
				{options.map(([optionValue, optionLabel]) => (
					<option key={optionValue} value={optionValue}>
						{optionLabel}
					</option>
				))}
			</select>
		</div>
	);
}

/** Only an https address leaves the page: what scans stored is not trusted to be a link. */
function safeHref(url: string): string | null {
	try {
		return new URL(url).protocol === "https:" ? url : null;
	} catch {
		return null;
	}
}

/** One quiet line, not a button on every row, for a workspace that has not connected Track. */
function ConnectTrackLine() {
	const { slug } = useWorkspace();
	const canManage = isAdminRole(useMyRole());
	if (!canManage) return <p className="text-sm text-muted-foreground">{TEXT.connectTrackMember}</p>;
	return (
		<p className="text-sm text-muted-foreground">
			{TEXT.connectTrackAdmin}{" "}
			<Link
				to="/$workspace/settings/track"
				params={{ workspace: slug }}
				className="underline underline-offset-2"
			>
				{TEXT.toTrackSettings}
			</Link>
		</p>
	);
}

function FindingDetails({
	finding,
	grouped = false,
	showConnection = true,
}: {
	finding: FindingView;
	grouped?: boolean;
	showConnection?: boolean;
}) {
	return (
		<p className="wrap-anywhere text-xs text-muted-foreground">
			{showConnection && `${TEXT.connection(finding.connectionName)} · `}
			{grouped ? (
				<>
					<ShortDate at={finding.firstSeenAt} words={TEXT.firstSeen} /> ·{" "}
					<ShortDate at={finding.lastSeenAt} words={TEXT.lastSeen} />
				</>
			) : (
				<RelativeTime at={finding.firstSeenAt} words={TEXT.firstSeen} />
			)}
			{finding.source === "dependency" &&
				` · ${finding.fixedVersion ? TEXT.fixedIn(finding.fixedVersion) : TEXT.noFix}`}
			{finding.status === "resolved" && ` · ${TEXT.resolvedNote}`}
		</p>
	);
}

function FindingRow({
	finding,
	isNew,
	track,
	group,
}: {
	finding: FindingView;
	isNew: boolean;
	track: TrackStatusView;
	group?: { sharedAdvice: boolean; sharedConnection: boolean };
}) {
	const { slug } = useWorkspace();
	const router = useRouter();
	const canManage = isAdminRole(useMyRole());
	const [dismissing, setDismissing] = useState(false);
	// A press waits on Track, which can take seconds: the buttons say so and take no second press.
	const [busy, setBusy] = useState(false);
	const href = safeHref(finding.url);
	const grouped = !!group;
	const actionStyle = grouped
		? ({ variant: "link", size: "sm", className: "h-7 px-0 text-xs" } as const)
		: ({ variant: "outline", size: "sm" } as const);

	async function undismiss() {
		setBusy(true);
		try {
			const result = await changeFindings(slug, { action: "undismiss", id: finding.id });
			if (result.ok) toast.success(TEXT.undismissed);
			else toast.error(result.error);
			await reloadFindings(router);
		} finally {
			setBusy(false);
		}
	}

	async function inTrack(action: "file" | "ask-fix") {
		setBusy(true);
		try {
			const result = await changeFindings(slug, { action, id: finding.id });
			if (!result.ok) toast.error(result.error);
			else if (action === "file") {
				const link = result.track;
				toast.success(
					link?.state === "proposed" ? TEXT.filedProposed : TEXT.filed(link?.key ?? "Track"),
				);
			} else toast.success(result.waiting ? TEXT.fixWaiting : TEXT.fixSent);
			await reloadFindings(router);
		} finally {
			setBusy(false);
		}
	}

	const open = finding.status === "open";
	const link = finding.track;
	const trackHref = safeTrackHref(link?.url ?? null);
	const askFix =
		open &&
		track.canAskFix &&
		finding.source === "dependency" &&
		finding.fixedVersion !== null &&
		link?.state !== "proposed" &&
		link?.state !== "filing" &&
		!link?.fixRequested;

	return (
		<li
			id={`finding-${finding.id}`}
			className={cn("scroll-mt-4 space-y-2 target:bg-accent", grouped ? "py-2.5" : "p-4")}
		>
			<div
				className={cn(
					"flex flex-wrap justify-between",
					grouped ? "items-center gap-x-3 gap-y-1" : "items-start gap-3",
				)}
			>
				<div className="min-w-0 space-y-1">
					{grouped ? (
						<>
							<p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
								<span className="wrap-anywhere">{finding.subject}</span>
								{isNew && <NewBadge />}
							</p>
							<FindingDetails finding={finding} grouped showConnection={!group?.sharedConnection} />
						</>
					) : (
						<>
							<FindingHeading finding={finding} isNew={isNew} />
							<p className="wrap-anywhere text-sm text-muted-foreground">{finding.subject}</p>
						</>
					)}
				</div>
				<div className={cn("flex flex-wrap items-center", grouped ? "gap-x-3 gap-y-1" : "gap-2")}>
					{href && (
						<Button asChild {...actionStyle}>
							<a href={href} target="_blank" rel="noreferrer noopener">
								{TEXT.openIn[finding.source]}
							</a>
						</Button>
					)}
					{link?.state === "filing" && (
						<span className="text-sm text-muted-foreground">{TEXT.filing}</span>
					)}
					{link && link.state !== "filing" && trackHref && (
						<Button asChild {...actionStyle}>
							<a href={trackHref} target="_blank" rel="noreferrer noopener">
								{link.state === "proposed"
									? TEXT.proposed
									: link.key
										? TEXT.openInTrack(link.key)
										: TEXT.openInTrackNoKey}
							</a>
						</Button>
					)}
					{link?.state === "proposed" && !trackHref && (
						<span className="text-sm text-muted-foreground">{TEXT.proposed}</span>
					)}
					{!link && open && track.configured && (
						<LiveButton {...actionStyle} disabled={busy} onClick={() => inTrack("file")}>
							{busy ? TEXT.filing : TEXT.fileInTrack}
						</LiveButton>
					)}
					{askFix && (
						<LiveButton {...actionStyle} disabled={busy} onClick={() => inTrack("ask-fix")}>
							{TEXT.askFix}
						</LiveButton>
					)}
					{canManage && finding.status !== "dismissed" && (
						<Button {...actionStyle} onClick={() => setDismissing(true)}>
							{TEXT.dismiss}
						</Button>
					)}
					{canManage && finding.status === "dismissed" && (
						<LiveButton {...actionStyle} disabled={busy} onClick={undismiss}>
							{TEXT.undismiss}
						</LiveButton>
					)}
				</div>
			</div>
			{!group?.sharedAdvice && <Guidance finding={finding} />}
			{!grouped && <FindingDetails finding={finding} />}
			{link?.fixRequested && (
				<p className="wrap-anywhere text-sm text-muted-foreground">{TEXT.fixAsked}</p>
			)}
			{finding.status === "dismissed" && finding.dismissReason && (
				<p className="wrap-anywhere text-sm text-muted-foreground">
					{TEXT.dismissedWhy(finding.dismissReason)}
				</p>
			)}
			{dismissing && <DismissDialog finding={finding} onClose={() => setDismissing(false)} />}
		</li>
	);
}

function DismissDialog({ finding, onClose }: { finding: FindingView; onClose: () => void }) {
	const { slug } = useWorkspace();
	const router = useRouter();
	const [reason, setReason] = useState("");
	const [pending, setPending] = useState(false);
	const { marker, onCloseAutoFocus } = useFocusReturn();
	const [error, setError] = useState<string | null>(null);

	async function submit(event: FormEvent) {
		event.preventDefault();
		setPending(true);
		setError(null);
		const result = await changeFindings(slug, { action: "dismiss", id: finding.id, reason });
		setPending(false);
		if (!result.ok) {
			setError(result.error);
			return;
		}
		toast.success(TEXT.dismissed);
		await reloadFindings(router);
		onClose();
	}

	return (
		<>
			{marker}
			<Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
				<DialogContent className="max-w-md" onCloseAutoFocus={onCloseAutoFocus}>
					<form onSubmit={submit} className="space-y-4">
						<DialogHeader>
							<DialogTitle>{TEXT.dismissTitle}</DialogTitle>
							<DialogDescription>{TEXT.dismissBody}</DialogDescription>
						</DialogHeader>
						<p className="wrap-anywhere text-sm font-medium">{finding.title}</p>
						<div className="space-y-1.5">
							<Label htmlFor="dismiss-reason">{TEXT.reasonLabel}</Label>
							<Input
								id="dismiss-reason"
								{...fieldError(error, "dismiss-error", { invalid: true })}
								value={reason}
								onChange={(event) => setReason(event.target.value)}
								maxLength={MAX_DISMISS_REASON}
								required
								autoComplete="off"
							/>
							<p className="text-xs text-muted-foreground">
								{TEXT.reasonHint(formatNumber(MAX_DISMISS_REASON))}
							</p>
						</div>
						{error && (
							<p id="dismiss-error" role="alert" className="text-sm text-destructive">
								{error}
							</p>
						)}
						<DialogFooter className="gap-2">
							<LiveButton type="button" variant="outline" onClick={onClose} disabled={pending}>
								{TEXT.cancel}
							</LiveButton>
							<LiveButton type="submit" disabled={pending}>
								{TEXT.dismiss}
							</LiveButton>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
		</>
	);
}
