import { useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { LiveButton } from "#/components/live-button";
import { DateTime } from "#/components/time";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { ConfirmDialog } from "#/components/workspace/confirm-dialog";
import { useWorkspace } from "#/components/workspace/context";
import { changeWebhook, type WebhookView } from "#/lib/webhooks";

const TEXT = {
	title: "Webhook",
	intro:
		"Guard can call an address of yours when a scan finds new critical or high findings, so that an agent can start on them. This is for the whole workspace. Calls go out with the hourly run, each signed.",
	address: "Address",
	add: "Add address",
	test: "Send a test",
	rotate: "Change secret",
	remove: "Remove",
	secret: "Signing secret. Copy it now: it is not shown again.",
	tested: "The receiver accepted the test.",
	removed: "Removed.",
	rotateTitle: "Change the signing secret?",
	rotateBody:
		"The old secret stops working at once. The receiver can't check a call until it has the new one.",
	removeTitle: "Remove the address?",
	removeBody: (waiting: number) =>
		`Guard stops calling this address, and its signing secret is gone. ${
			waiting === 0
				? "No call is waiting."
				: `${waiting} waiting ${waiting === 1 ? "call is" : "calls are"} dropped, and what ${waiting === 1 ? "it names" : "they name"} is not sent again.`
		}`,
	delivered: (when: string) => `The last call arrived on ${when}.`,
	pending: (when: string) =>
		`The last call did not arrive (${when}). Guard tries again for a day, with longer pauses.`,
	failed: (when: string) => `The last call never arrived. Guard gave up on ${when}.`,
	givenUp: (count: number) => `Calls given up after a day, in the last week: ${count}.`,
};

export function WebhookSettings({ view }: { view: WebhookView }) {
	const { slug } = useWorkspace();
	const router = useRouter();
	const [url, setUrl] = useState("");
	const [secret, setSecret] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const [asking, setAsking] = useState<"rotate" | "remove" | null>(null);

	async function run(change: Parameters<typeof changeWebhook>[1], saved?: string) {
		setPending(true);
		const result = await changeWebhook(slug, change);
		setPending(false);
		if (!result.ok) {
			toast.error(result.error);
			return;
		}
		if (saved) toast.success(saved);
		if (change.action === "add") setUrl("");
		if (change.action !== "test") setSecret(result.secret ?? null);
		await router.invalidate();
	}

	function add(event: FormEvent) {
		event.preventDefault();
		void run({ action: "add", url });
	}

	const { last } = view;
	return (
		<section aria-labelledby="webhook-heading" className="space-y-3">
			<div className="space-y-1">
				<h3 id="webhook-heading" className="text-base font-semibold">
					{TEXT.title}
				</h3>
				<p className="text-sm text-muted-foreground">{TEXT.intro}</p>
			</div>
			{view.url ? (
				<div className="space-y-3 rounded-lg border p-4">
					<p className="break-all font-mono text-sm">{view.url}</p>
					{last && (
						<p className="text-sm text-muted-foreground">
							<DateTime at={last.at} words={TEXT[last.status]} />
						</p>
					)}
					{view.givenUp > 0 && <p className="text-sm">{TEXT.givenUp(view.givenUp)}</p>}
					<div className="flex flex-wrap gap-2">
						<LiveButton
							variant="outline"
							disabled={pending}
							onClick={() => void run({ action: "test" }, TEXT.tested)}
						>
							{TEXT.test}
						</LiveButton>
						<LiveButton variant="outline" disabled={pending} onClick={() => setAsking("rotate")}>
							{TEXT.rotate}
						</LiveButton>
						<LiveButton variant="outline" disabled={pending} onClick={() => setAsking("remove")}>
							{TEXT.remove}
						</LiveButton>
					</div>
				</div>
			) : (
				<form onSubmit={add} className="space-y-2 rounded-lg border p-4">
					<Label htmlFor="webhook-url">{TEXT.address}</Label>
					<div className="flex flex-wrap gap-2">
						<Input
							id="webhook-url"
							type="url"
							required
							placeholder="https://"
							className="min-w-0 flex-1"
							value={url}
							onChange={(event) => setUrl(event.target.value)}
						/>
						<LiveButton type="submit" disabled={pending}>
							{TEXT.add}
						</LiveButton>
					</div>
				</form>
			)}
			{asking === "rotate" && (
				<ConfirmDialog
					title={TEXT.rotateTitle}
					confirmLabel={TEXT.rotate}
					onConfirm={() => run({ action: "rotate" })}
					onClose={() => setAsking(null)}
				>
					{TEXT.rotateBody}
				</ConfirmDialog>
			)}
			{asking === "remove" && (
				<ConfirmDialog
					title={TEXT.removeTitle}
					confirmLabel={TEXT.remove}
					onConfirm={() => run({ action: "remove" }, TEXT.removed)}
					onClose={() => setAsking(null)}
				>
					{TEXT.removeBody(view.waiting)}
				</ConfirmDialog>
			)}
			{secret && (
				<div role="status" className="space-y-1 rounded-lg border p-4">
					<p className="text-sm">{TEXT.secret}</p>
					<code className="block break-all text-sm">{secret}</code>
				</div>
			)}
		</section>
	);
}
