export interface WebhookView {
	/** The address Guard calls, or null when there is none. */
	url: string | null;
	/** The call tried most recently. */
	last: {
		status: "pending" | "delivered" | "failed";
		responseStatus: number | null;
		at: number;
	} | null;
	/** Calls of the last week that never arrived and were given up after a day. */
	givenUp: number;
	/** Calls that have not arrived yet. Removing the address drops them. */
	waiting: number;
}
