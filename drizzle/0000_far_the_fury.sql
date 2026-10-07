CREATE TABLE `playtest_login_attempts` (
	`bucket` text PRIMARY KEY NOT NULL,
	`attempts` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `playtest_operations` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`kind` text NOT NULL,
	`fingerprint` text NOT NULL,
	`status` text NOT NULL,
	`provider_id` text,
	`context_json` text NOT NULL,
	`result_json` text,
	`blob_key` text,
	`error` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `playtest_operations_owner_created` ON `playtest_operations` (`owner`,`created_at`);--> statement-breakpoint
CREATE INDEX `playtest_operations_created` ON `playtest_operations` (`created_at`);