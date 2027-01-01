import { type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { Button } from "#/components/ui/button";
import { Notice } from "#/components/workspace/notice";
import { referenceIn } from "#/lib/error-reference";
import { isMissingCode, reloadOncePerBuild } from "#/lib/new-build";

const TEXT = {
	title: "Something went wrong",
	retry: "Try again",
	failed: "This page could not be loaded.",
	referenceBefore:
		"If it keeps happening, whoever runs this server can find it in the log under the reference",
	newTitle: "A newer version of Guard is available",
	newText: "This page was opened before the update. Reload it to continue.",
	reload: "Reload the page",
};

/**
 * What a page shows when it fails to load, with a retry. No more than that it failed, never the
 * error's own message: it comes from the server, and what failed there may have put anything in
 * it, as a failed database query once put its statement and values. A reference, if the failure
 * has one, is shown so that whoever runs the server can find it in the log.
 *
 * A page opened before a release that calls code the server no longer has loads the new version,
 * once for this build; if that does not help, it says so and offers a reload (WEB-366).
 */
export function RouteError({ error }: ErrorComponentProps) {
	const router = useRouter();
	const reference = referenceIn(error);
	const olderBuild = isMissingCode(error);
	useEffect(() => {
		if (olderBuild) reloadOncePerBuild();
	}, [olderBuild]);
	if (olderBuild) {
		return (
			<Notice
				title={TEXT.newTitle}
				action={
					<Button variant="outline" onClick={() => window.location.reload()}>
						{TEXT.reload}
					</Button>
				}
			>
				{TEXT.newText}
			</Notice>
		);
	}
	return (
		<Notice
			title={TEXT.title}
			action={
				<Button variant="outline" onClick={() => void router.invalidate()}>
					{TEXT.retry}
				</Button>
			}
		>
			{TEXT.failed}
			{reference && (
				<>
					{" "}
					{TEXT.referenceBefore} <code>{reference}</code>.
				</>
			)}
		</Notice>
	);
}
