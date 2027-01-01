export interface NotificationsView {
	/** An email when a scan finds new critical or high findings. */
	alertEmail: boolean;
	/** The Monday summary. */
	digestEmail: boolean;
	/** Where email goes: the address of the signed-in account. */
	email: string;
	/** Guard mails only a verified address. */
	emailVerified: boolean;
	/** Whether this server can send email at all. Switches still save when it cannot. */
	emailConfigured: boolean;
}
