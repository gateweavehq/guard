import { useNavigate } from "@tanstack/react-router";
import { Search, Settings, UserPlus } from "lucide-react";
import { MAX_FINDINGS_SEARCH, searchableText } from "#/lib/connections";
import { isAdminRole, useMyRole, useWorkspace } from "./context";
import { PAGES, SERVER_PAGE, SETTINGS_TABS } from "./pages";
import { SearchDialog, type SearchGroup } from "./search-dialog";

/** The search's words, here so that translating them takes one place. */
const TEXT = {
	placeholder: "Search open findings or go to…",
	description: "Go to a page or a setting, or look for a text in the open findings.",
	openOnly: "Open only",
	pages: "Pages",
	start: "Start",
	settings: "Settings",
	invite: "Invite people",
	findings: (text: string) =>
		text.length > MAX_FINDINGS_SEARCH
			? `Search findings for the first ${MAX_FINDINGS_SEARCH} characters of this text`
			: `Search findings for “${text}”`,
};

/** Guard's search: its pages and settings, and any other text in the findings. */
export function WorkspaceSearch({ onClose }: { onClose: () => void }) {
	const navigate = useNavigate();
	const { slug, ownsServer } = useWorkspace();
	const admin = isAdminRole(useMyRole());
	const params = { workspace: slug };

	const groups: SearchGroup[] = [
		{
			heading: TEXT.pages,
			entries: [...PAGES, ...(ownsServer ? [SERVER_PAGE] : [])].map((page) => ({
				id: page.to,
				label: page.label,
				icon: page.icon,
				keywords: ["go to"],
				run: () => void navigate({ to: page.to, params }),
			})),
		},
		{
			heading: TEXT.settings,
			whenTyped: true,
			entries: SETTINGS_TABS.map((tab) => ({
				id: tab.to,
				label: tab.label,
				icon: Settings,
				keywords: ["settings", ...tab.words],
				run: () => void navigate({ to: tab.to, params }),
			})),
		},
	];
	if (admin)
		groups.push({
			heading: TEXT.start,
			entries: [
				{
					id: "invite",
					label: TEXT.invite,
					icon: UserPlus,
					keywords: ["member", "add", "new"],
					run: () =>
						void navigate({ to: "/$workspace/settings/members", params, search: { invite: true } }),
				},
			],
		});

	return (
		<SearchDialog
			placeholder={TEXT.placeholder}
			description={TEXT.description}
			groups={groups}
			forText={(text) => ({
				id: "findings-text",
				label: TEXT.findings(text),
				icon: Search,
				hint: TEXT.openOnly,
				run: () =>
					void navigate({
						to: "/$workspace/findings",
						params,
						search: { q: searchableText(text) },
					}),
			})}
			onClose={onClose}
		/>
	);
}
