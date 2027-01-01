/** How the last scan of a connection went, as its row stores it. */
export interface ScanState {
	lastScanOutcome: string | null;
	trafficOutcome: string | null;
	tokensOutcome: string | null;
	dnssecOutcome: string | null;
	lockfilesOutcome: string | null;
	/** Only where the weekly summary asks: account changes are no findings. */
	changesOutcome?: string | null;
}

/**
 * What the last scan of a connection left unchecked, in words; empty when it read all of it. "No
 * open findings" says nothing about these parts.
 */
export function notChecked(state: ScanState): string[] {
	if (state.lastScanOutcome === null) return ["not scanned yet"];
	const zonesUnseen = state.lastScanOutcome === "zones_unseen";
	if (state.lastScanOutcome !== "ok" && !zonesUnseen) return ["the last scan did not work"];
	return (
		[
			["Security Insights of the zones", zonesUnseen ? "zones_unseen" : "ok"],
			["dependencies", state.lockfilesOutcome],
			["traffic", state.trafficOutcome],
			["API tokens", state.tokensOutcome],
			["DNSSEC", state.dnssecOutcome],
			["account changes", state.changesOutcome ?? null],
		] as const
	)
		.filter(([, outcome]) => outcome !== null && outcome !== "ok")
		.map(([part]) => part);
}
