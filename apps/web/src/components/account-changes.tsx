import { DateTime } from "#/components/time";
import type { AccountChangesView, ChangeKind } from "#/lib/connection-schemas";
import { formatNumber } from "#/lib/numbers";

const KINDS: Record<ChangeKind, string> = {
	token_changed: "API token created or changed",
	member_changed: "Member added or changed",
	rule_removed: "Rule or ruleset deleted or switched off",
	dns_unproxied: "DNS record no longer proxied",
	tls_weakened: "SSL/TLS setting weakened",
	access_removed: "Access application or policy deleted",
};

const HOW: Record<string, string> = {
	dash: "in the dashboard",
	api: "through the API",
	api_token: "with an API token",
	api_key: "with the Global API Key",
	oauth: "with an OAuth token",
	origin_ca_key: "with an Origin CA key",
};

/** Why nothing was read, which is never the same as nothing having changed. */
function notRead(outcome: string | null): string | null {
	if (outcome === "ok") return null;
	if (outcome === null) return "Not read yet.";
	if (outcome === "forbidden" || outcome === "unauthorized") {
		return "Not read: Account › Audit Logs › Read is missing. Add it to the token to see what changes in the account.";
	}
	return "Not read at the last scan. Guard tries again.";
}

/** What changed in a connected account in the last 90 days, on its row of the connections page. */
export function AccountChanges({ view }: { view: AccountChangesView }) {
	const problem = notRead(view.outcome);
	const total = view.products.reduce((sum, row) => sum + row.count, 0);
	return (
		<details className="rounded-md border text-sm">
			<summary className="cursor-pointer p-3 font-medium focus-visible:outline-2 focus-visible:outline-ring">
				Changes
			</summary>
			<div className="space-y-3 border-t p-3">
				{problem && <p>{problem}</p>}
				{view.behind && <p>Behind: there is more in the log, read within the hour.</p>}
				{/* While behind, part of the log is unread, so nothing can be said to be missing. */}
				{view.outcome === "ok" && !view.behind && view.changes.length === 0 && view.readFrom && (
					<p className="text-muted-foreground">
						No change of a kind that is listed here since <DateTime at={view.readFrom} />.
					</p>
				)}
				{view.changes.length > 0 && (
					<ul className="divide-y">
						{view.changes.map((change) => (
							<li key={change.id} className="space-y-0.5 py-2">
								<p className="font-medium">{KINDS[change.kind]}</p>
								<p className="wrap-anywhere text-muted-foreground">
									<DateTime at={change.at} /> · {change.product} · {change.resourceType}
									{change.resourceId && ` ${change.resourceId}`}
									{change.context && HOW[change.context] && ` · ${HOW[change.context]}`}
								</p>
							</li>
						))}
					</ul>
				)}
				{total > 0 && (
					<p className="wrap-anywhere text-muted-foreground">
						All changes read, by product:{" "}
						{view.products.map((row) => `${row.product} ${formatNumber(row.count)}`).join(", ")}
					</p>
				)}
				<p>
					<a
						href={view.logUrl}
						target="_blank"
						rel="noreferrer"
						className="underline underline-offset-4"
					>
						See who made them in Cloudflare's audit log
					</a>
				</p>
			</div>
		</details>
	);
}
