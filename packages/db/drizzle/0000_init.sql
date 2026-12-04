CREATE TABLE "alerts" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"region" text,
	"community_ids" text[] NOT NULL,
	"data" jsonb NOT NULL,
	"first_raised_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"cleared_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "analytics_daily" (
	"day" date NOT NULL,
	"region" text NOT NULL,
	"metrics" jsonb NOT NULL,
	CONSTRAINT "analytics_daily_day_region_pk" PRIMARY KEY("day","region")
);
--> statement-breakpoint
CREATE TABLE "assessments" (
	"run_id" bigint NOT NULL,
	"community_id" text NOT NULL,
	"region" text NOT NULL,
	"risk" text NOT NULL,
	"score" double precision NOT NULL,
	"factors" jsonb NOT NULL,
	CONSTRAINT "assessments_run_id_community_id_pk" PRIMARY KEY("run_id","community_id")
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"summary" text NOT NULL,
	"mode" text NOT NULL,
	"region" text,
	"device_id" text,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vehicle_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" text,
	"community_id" text NOT NULL,
	"region" text,
	"s3_key" text NOT NULL,
	"mime" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"uploaded_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "forecasts" (
	"run_id" bigint NOT NULL,
	"community_id" text NOT NULL,
	"region" text NOT NULL,
	"resource" text NOT NULL,
	"horizon" integer NOT NULL,
	"shortage" double precision NOT NULL,
	"days_remaining" double precision NOT NULL,
	"risk" text NOT NULL,
	"risk_score" double precision NOT NULL,
	CONSTRAINT "forecasts_run_id_community_id_resource_horizon_pk" PRIMARY KEY("run_id","community_id","resource","horizon")
);
--> statement-breakpoint
CREATE TABLE "gauge_readings" (
	"gauge_id" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"level_m" double precision NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "gauge_readings_gauge_id_recorded_at_pk" PRIMARY KEY("gauge_id","recorded_at")
);
--> statement-breakpoint
CREATE TABLE "model_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"trigger" text NOT NULL,
	"inputs_hash" text NOT NULL,
	"world_seq" bigint NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"summary" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operator_zones" (
	"operator_id" text NOT NULL,
	"region" text NOT NULL,
	CONSTRAINT "operator_zones_operator_id_region_pk" PRIMARY KEY("operator_id","region")
);
--> statement-breakpoint
CREATE TABLE "operators" (
	"id" text PRIMARY KEY NOT NULL,
	"keycloak_sub" text,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"last_sign_in_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_keys" (
	"key" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"value" jsonb,
	"by" text NOT NULL,
	"device_id" text,
	"region" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_receipts" (
	"idempotency_key" uuid PRIMARY KEY NOT NULL,
	"operator_id" text NOT NULL,
	"command" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vehicles" (
	"id" text PRIMARY KEY NOT NULL,
	"home_depot_id" text NOT NULL,
	"mode" text NOT NULL,
	"callsign" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "weather_observations" (
	"community_id" text NOT NULL,
	"region" text NOT NULL,
	"observed_for" date NOT NULL,
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "weather_observations_community_id_observed_for_source_pk" PRIMARY KEY("community_id","observed_for","source")
);
--> statement-breakpoint
CREATE TABLE "world_entities" (
	"collection" text NOT NULL,
	"id" text NOT NULL,
	"data" jsonb,
	"community_id" text,
	"region" text,
	"version" integer DEFAULT 1 NOT NULL,
	"seq" bigint NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	"device_id" text,
	CONSTRAINT "world_entities_collection_id_pk" PRIMARY KEY("collection","id")
);
--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_run_id_model_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."model_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecasts" ADD CONSTRAINT "forecasts_run_id_model_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."model_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_zones" ADD CONSTRAINT "operator_zones_operator_id_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."operators"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_log_id_uq" ON "audit_log" USING btree ("id");--> statement-breakpoint
CREATE UNIQUE INDEX "device_tokens_hash_uq" ON "device_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "operators_email_uq" ON "operators" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "operators_sub_uq" ON "operators" USING btree ("keycloak_sub");--> statement-breakpoint
CREATE INDEX "world_entities_seq_idx" ON "world_entities" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "world_entities_region_idx" ON "world_entities" USING btree ("collection","region");