import { Link, useRouterState } from "@tanstack/react-router";
import {
	ArrowLeftRight,
	ChevronDown,
	FileText,
	LogOut,
	Menu,
	Scale,
	Settings,
	Shield,
	UserPlus,
	UserRound,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { MemberAvatar } from "#/components/members/member-avatar";
import { Button } from "#/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { authClient } from "#/lib/auth-client";
import { legalEntries } from "#/lib/legal";
import { badgeText, FINDINGS_SEEN_EVENT } from "#/lib/new-findings";
import { signOutToSignIn } from "#/lib/session-end";
import { cn } from "#/lib/utils";
import { isAdminRole, useMyRole, useWorkspace } from "./context";
import { PAGES, SERVER_PAGE } from "./pages";
import { SearchButton, SearchIconButton } from "./search-button";
import { useSearch } from "./use-search";

const loadSearch = () => import("./workspace-search").then((module) => module.WorkspaceSearch);

/** The navigation's words, here so that translating them takes one place. */
const TEXT = {
	skip: "Skip to content",
	menu: "Menu",
	newFindings: (count: number) => `${count} new ${count === 1 ? "finding" : "findings"}`,
};

export function AppShell({ children }: { children: ReactNode }) {
	const { name } = useWorkspace();
	const [menuOpen, setMenuOpen] = useState(false);
	const menuButton = useRef<HTMLButtonElement>(null);
	const sidebar = useRef<HTMLElement>(null);
	const search = useSearch(loadSearch);
	const pathname = useRouterState({ select: (state) => state.location.pathname });

	// On small screens the sidebar is an overlay; close it once the user has gone somewhere.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs on navigation by design.
	useEffect(() => setMenuOpen(false), [pathname]);

	// Closing the overlay by hand gives the focus back to the button that opened it, so a keyboard
	// user is not left on something that just slid off screen. The page behind takes no focus
	// while it is inert, so it has to stop being that first.
	const closeMenu = useCallback(() => {
		flushSync(() => setMenuOpen(false));
		menuButton.current?.focus();
	}, []);

	// The open overlay takes the focus and Escape closes it. A window widened past the point
	// where the sidebar is part of the page closes it too, or the page would stay inert.
	useEffect(() => {
		if (!menuOpen) return;
		sidebar.current?.querySelector<HTMLElement>("button, a")?.focus();
		const close = (event: KeyboardEvent) => {
			if (event.key === "Escape") closeMenu();
		};
		const wide = window.matchMedia("(min-width: 48rem)");
		const widened = () => {
			if (wide.matches) setMenuOpen(false);
		};
		window.addEventListener("keydown", close);
		wide.addEventListener("change", widened);
		return () => {
			window.removeEventListener("keydown", close);
			wide.removeEventListener("change", widened);
		};
	}, [menuOpen, closeMenu]);

	return (
		<div className="flex h-dvh overflow-hidden">
			<a
				href="#content"
				className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:border focus:bg-background focus:px-3 focus:py-2 focus:text-sm"
			>
				{TEXT.skip}
			</a>
			{menuOpen && (
				<button
					type="button"
					aria-label="Close menu"
					className="fixed inset-0 z-30 bg-black/40 md:hidden"
					onClick={closeMenu}
				/>
			)}
			<aside
				ref={sidebar}
				id="workspace-sidebar"
				// Only as an overlay is it a dialog.
				{...(menuOpen && { role: "dialog", "aria-modal": true, "aria-label": TEXT.menu })}
				className={cn(
					"fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r bg-background md:static md:w-60 md:translate-x-0",
					// Out of sight it is also out of reach of the keyboard and a screen reader.
					// Opening, it is visible at once, so that it can take the focus.
					menuOpen
						? "translate-x-0 transition-[translate]"
						: "-translate-x-full transition-[translate,visibility] max-md:invisible",
				)}
			>
				<Sidebar
					onSearch={() => {
						setMenuOpen(false);
						search.open();
					}}
				/>
			</aside>
			<div className="flex min-w-0 flex-1 flex-col" inert={menuOpen}>
				<div className="flex h-12 shrink-0 items-center gap-2 border-b px-2 md:hidden">
					<Button
						ref={menuButton}
						variant="ghost"
						size="icon"
						aria-label="Open menu"
						aria-expanded={menuOpen}
						aria-controls="workspace-sidebar"
						onClick={() => setMenuOpen(true)}
					>
						<Menu />
					</Button>
					<span className="truncate text-sm font-medium">{name}</span>
					<SearchIconButton onClick={search.open} />
				</div>
				<main id="content" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">
					{children}
				</main>
			</div>
			{search.dialog}
		</div>
	);
}

const navLink =
	"flex h-8 items-center gap-2 rounded-md px-2 text-sm text-foreground/80 hover:bg-accent hover:text-foreground";
const activeNavLink = "bg-accent font-medium text-foreground";

/**
 * How many open findings are new to this member, as the server counts them. It is asked again after
 * every navigation, which is when the count can change for them, and cleared at once when they open
 * Findings.
 */
function useNewFindings(slug: string): number {
	const [count, setCount] = useState(0);
	const pathname = useRouterState({ select: (state) => state.location.pathname });
	const latest = useRef(0);

	const ask = useCallback(() => {
		// Only the newest question counts: the answer to an older one may arrive after it, and may
		// predate the member opening Findings.
		const mine = ++latest.current;
		fetch(`/api/findings/${encodeURIComponent(slug)}/new`)
			.then((response) => (response.ok ? (response.json() as Promise<{ count?: unknown }>) : null))
			.then((body) => {
				if (mine === latest.current && typeof body?.count === "number") setCount(body.count);
			})
			.catch(() => undefined);
	}, [slug]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: asks again on each navigation.
	useEffect(ask, [ask, pathname]);

	useEffect(() => {
		window.addEventListener(FINDINGS_SEEN_EVENT, ask);
		return () => window.removeEventListener(FINDINGS_SEEN_EVENT, ask);
	}, [ask]);
	return count;
}

function Sidebar({ onSearch }: { onSearch: () => void }) {
	const { slug, user, ownsServer } = useWorkspace();
	const newFindings = useNewFindings(slug);

	return (
		<>
			<div className="p-2">
				<WorkspaceMenu />
			</div>
			<div className="px-2 pb-0.5">
				<SearchButton onClick={onSearch} className={cn(navLink, "w-full")} />
			</div>
			<nav aria-label="Workspace" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2">
				{[...PAGES, ...(ownsServer ? [SERVER_PAGE] : [])].map(({ to, label, icon: Icon }) => (
					<Link
						key={to}
						to={to}
						params={{ workspace: slug }}
						className={navLink}
						activeProps={{ className: activeNavLink }}
					>
						<Icon className="size-4" />
						{label}
						{to === "/$workspace/findings" && newFindings > 0 && (
							<span
								className="ml-auto rounded-full bg-primary px-1.5 text-xs font-medium tabular-nums text-primary-foreground"
								title={TEXT.newFindings(newFindings)}
							>
								<span aria-hidden="true">{badgeText(newFindings)}</span>
								<span className="sr-only">{TEXT.newFindings(newFindings)}</span>
							</span>
						)}
					</Link>
				))}
			</nav>
			<div className="flex items-center gap-2 border-t p-3">
				<MemberAvatar member={user} className="size-6" />
				<p className="min-w-0 flex-1 truncate text-sm">{user.name}</p>
			</div>
		</>
	);
}

const LEGAL_ICONS = { notice: Scale, privacy: Shield, terms: FileText };

function WorkspaceMenu() {
	const { name, slug, legal } = useWorkspace();
	const legalPages = legalEntries(legal);
	const admin = isAdminRole(useMyRole());

	async function signOut() {
		const failed = await signOutToSignIn(() => authClient.signOut());
		if (failed) toast.error("Could not sign out", { description: failed });
	}

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					className="flex h-9 w-full items-center gap-2 rounded-md px-2 text-sm font-medium hover:bg-accent"
				>
					<span className="flex size-5 items-center justify-center rounded bg-primary text-[11px] text-primary-foreground">
						{name.slice(0, 1).toUpperCase()}
					</span>
					<span className="truncate">{name}</span>
					<ChevronDown className="ml-auto size-4 text-muted-foreground" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-56">
				<DropdownMenuLabel className="truncate text-xs text-muted-foreground">
					{name}
				</DropdownMenuLabel>
				{admin && (
					<DropdownMenuItem asChild>
						<Link
							to="/$workspace/settings/members"
							params={{ workspace: slug }}
							search={{ invite: true }}
						>
							<UserPlus />
							Invite people
						</Link>
					</DropdownMenuItem>
				)}
				<DropdownMenuItem asChild>
					<Link to="/$workspace/settings" params={{ workspace: slug }}>
						<Settings />
						Settings
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem asChild>
					<Link to="/">
						<ArrowLeftRight />
						Switch workspace
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem asChild>
					<Link to="/settings/account">
						<UserRound />
						Your account
					</Link>
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				{legalPages.map(({ kind, label, href }) => {
					const Icon = LEGAL_ICONS[kind];
					return (
						<DropdownMenuItem key={kind} asChild>
							<a href={href} target="_blank" rel="noreferrer">
								<Icon />
								{label}
							</a>
						</DropdownMenuItem>
					);
				})}
				{legalPages.length > 0 && <DropdownMenuSeparator />}
				<DropdownMenuItem onSelect={() => void signOut()}>
					<LogOut />
					Sign out
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
