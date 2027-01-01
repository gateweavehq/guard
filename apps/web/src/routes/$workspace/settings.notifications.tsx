import { createFileRoute, notFound } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Label } from "#/components/ui/label";
import { Switch } from "#/components/ui/switch";
import { VerifyEmailButton } from "#/components/verify-email";
import { WebhookSettings } from "#/components/webhook-settings";
import { useWorkspace } from "#/components/workspace/context";
import { changeNotifications, getNotifications, type NotificationsView } from "#/lib/notifications";
import { getWebhook } from "#/lib/webhooks";

/** Everything this screen says, in one place, so it can be translated without hunting for it. */
const TEXT = {
	title: "Notifications",
	intro: (workspace: string) =>
		`Choose what Guard emails you about ${workspace}. This is only for you: everyone chooses their own.`,
	alerts: "Alerts: findings, account changes, credential incidents",
	alertsHint:
		"At most one email an hour: new critical and high findings by title and where they are, changes in a Cloudflare account to check, and credential incidents from Track.",
	digest: "Weekly summary",
	digestHint:
		"On Mondays: what is open by severity, what is new and resolved this week, and how many requests the WAF stopped or challenged.",
	where: (email: string) => `Email goes to ${email}, the address of your account.`,
	unverified: (email: string) =>
		`Nothing is sent to ${email} until you verify it, whatever you choose here.`,
	noEmail:
		"This server can't send email yet, so nothing is sent whatever you choose here. Whoever runs it can set that up.",
	defaults: "Owners and admins get both by default. Members get none until they turn them on.",
	saved: "Saved.",
	missing: "Page not found",
};

export const Route = createFileRoute("/$workspace/settings/notifications")({
	head: () => ({ meta: [{ title: `${TEXT.title} · Gateweave Guard` }] }),
	loader: async ({ params }) => {
		const [view, webhook] = await Promise.all([
			getNotifications({ data: params.workspace }),
			getWebhook({ data: params.workspace }),
		]);
		if (!view) throw notFound();
		return { view, webhook };
	},
	component: NotificationsPage,
});

function NotificationsPage() {
	const { view, webhook } = Route.useLoaderData();
	const { name } = useWorkspace();

	return (
		<section aria-labelledby="notifications-heading" className="space-y-6">
			<div className="space-y-1">
				<h2 id="notifications-heading" className="text-base font-semibold">
					{TEXT.title}
				</h2>
				<p className="text-sm text-muted-foreground">{TEXT.intro(name)}</p>
			</div>
			<div className="divide-y rounded-lg border">
				<Choice
					id="alert-email"
					field="alertEmail"
					label={TEXT.alerts}
					hint={TEXT.alertsHint}
					initial={view.alertEmail}
				/>
				<Choice
					id="digest-email"
					field="digestEmail"
					label={TEXT.digest}
					hint={TEXT.digestHint}
					initial={view.digestEmail}
				/>
			</div>
			<WhereItGoes view={view} />
			{webhook && <WebhookSettings view={webhook} />}
		</section>
	);
}

function WhereItGoes({ view }: { view: NotificationsView }) {
	return (
		<div className="space-y-1 text-sm text-muted-foreground">
			{view.emailConfigured && !view.emailVerified ? (
				<>
					<p role="note">{TEXT.unverified(view.email)}</p>
					<VerifyEmailButton email={view.email} variant="outline" size="sm" />
				</>
			) : (
				<p>{TEXT.where(view.email)}</p>
			)}
			{!view.emailConfigured && <p role="note">{TEXT.noEmail}</p>}
			<p>{TEXT.defaults}</p>
		</div>
	);
}

/** One switch, which saves as soon as it moves and goes back if the server says no. */
function Choice({
	id,
	field,
	label,
	hint,
	initial,
}: {
	id: string;
	field: "alertEmail" | "digestEmail";
	label: string;
	hint: string;
	initial: boolean;
}) {
	const { slug } = useWorkspace();
	const [on, setOn] = useState(initial);
	const [pending, setPending] = useState(false);

	async function change(next: boolean) {
		setOn(next);
		setPending(true);
		const result = await changeNotifications(slug, { [field]: next });
		setPending(false);
		if (result.ok) {
			toast.success(TEXT.saved);
		} else {
			setOn(!next);
			toast.error(result.error);
		}
	}

	return (
		<div className="flex items-start justify-between gap-4 p-4">
			<div className="space-y-1">
				<Label htmlFor={id}>{label}</Label>
				<p id={`${id}-hint`} className="text-sm text-muted-foreground">
					{hint}
				</p>
			</div>
			<Switch
				id={id}
				checked={on}
				// Not `disabled`: that would drop the focus while the change is saved.
				aria-disabled={pending || undefined}
				aria-describedby={`${id}-hint`}
				className="aria-disabled:opacity-50"
				onCheckedChange={(next) => {
					if (!pending) void change(next);
				}}
			/>
		</div>
	);
}
