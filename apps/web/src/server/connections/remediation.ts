import type { FindingSource, RemediationSource } from "../../lib/connection-schemas";

const NO_PROSE =
	"Cloudflare did not send written guidance for this finding. Open it in the Cloudflare dashboard and review the recommended resolution there.";

export interface RemediationView {
	remediation: string | null;
	remediationSource: RemediationSource | null;
	remediationKey: string | null;
}

/**
 * What a finding's remediation means. Stored text is Cloudflare's own. When Cloudflare instead
 * sent a dashboard translation key, the read model says so in Guard's own words and keeps the key
 * as evidence rather than storing Guard's words as if the vendor wrote them.
 */
export function remediationOf(finding: {
	source: FindingSource;
	remediation: string | null;
	remediationKey: string | null;
}): RemediationView {
	if (finding.remediation) {
		return {
			remediation: finding.remediation,
			remediationSource: finding.source === "cloudflare" ? "cloudflare" : null,
			remediationKey: null,
		};
	}
	if (finding.source === "cloudflare" && finding.remediationKey) {
		return {
			remediation: NO_PROSE,
			remediationSource: "guard",
			remediationKey: finding.remediationKey,
		};
	}
	return { remediation: null, remediationSource: null, remediationKey: null };
}
