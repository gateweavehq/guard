-- Custom SQL migration: one invitation and one membership, however many requests arrive at once.
--
-- The plugin reads and then writes, so two invitations of one address sent at once both found
-- nothing and both wrote, and both could be accepted. The database now decides. A server that
-- already holds such twins keeps one of each first. No table refers to a member's id, so a
-- membership that goes leaves nothing pointing at it.
--
-- Two open invitations to one address: the one that lasts longest stays open, the others are
-- withdrawn and kept. The plugin writes addresses in lower case.
UPDATE `invitation` SET `status` = 'canceled' WHERE `status` = 'pending' AND `rowid` NOT IN (
	SELECT `keep` FROM (
		SELECT `rowid` AS `keep`, row_number() OVER (
			PARTITION BY `organization_id`, `email` ORDER BY `expires_at` DESC, `rowid` DESC
		) AS `place`
		FROM `invitation` WHERE `status` = 'pending'
	) WHERE `place` = 1
);--> statement-breakpoint
CREATE UNIQUE INDEX `invitation_pending_unique` ON `invitation` (`organization_id`,`email`) WHERE `status` = 'pending';--> statement-breakpoint
-- An invitation past its end still reads `pending`, and the plugin does not withdraw it when the
-- address is invited again. It makes way here, or it would refuse the new one.
CREATE TRIGGER `invitation_expired_makes_way`
BEFORE INSERT ON `invitation`
WHEN new.`status` = 'pending'
BEGIN
	UPDATE `invitation` SET `status` = 'canceled'
	WHERE `organization_id` = new.`organization_id` AND `email` = new.`email` AND `status` = 'pending'
		AND `expires_at` <= cast(unixepoch('subsecond') * 1000 as integer);
END;--> statement-breakpoint
-- Two memberships of one person: the one with the most rights stays (an owner before an admin
-- before a member, then the first made), the others go. An owner twin goes only beside an owner
-- that stays, so the workspace keeps its owner and the owner triggers let it go.
DELETE FROM `member` WHERE `rowid` NOT IN (
	SELECT `keep` FROM (
		SELECT `rowid` AS `keep`, row_number() OVER (
			PARTITION BY `organization_id`, `user_id`
			ORDER BY
				instr(',' || `role` || ',', ',owner,') > 0 DESC,
				instr(',' || `role` || ',', ',admin,') > 0 DESC,
				`created_at`, `rowid`
		) AS `place`
		FROM `member`
	) WHERE `place` = 1
);--> statement-breakpoint
CREATE UNIQUE INDEX `member_organization_user_unique` ON `member` (`organization_id`,`user_id`);
