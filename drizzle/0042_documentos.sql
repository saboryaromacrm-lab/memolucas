CREATE TABLE "doc_archivo" (
	"id" serial PRIMARY KEY NOT NULL,
	"documento_id" integer NOT NULL,
	"archivo" text NOT NULL,
	"datos_cifrados" text NOT NULL,
	"mime" text NOT NULL,
	"bytes" integer NOT NULL,
	"ancho" integer,
	"alto" integer,
	"con_mini" boolean DEFAULT false NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "doc_carpeta" (
	"id" serial PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documento" (
	"id" serial PRIMARY KEY NOT NULL,
	"carpeta_id" integer,
	"fijo_id" integer,
	"datos_cifrados" text NOT NULL,
	"vence" date,
	"aviso_dias" integer DEFAULT 15 NOT NULL,
	"aviso_para" date,
	"leido_ia" boolean DEFAULT false NOT NULL,
	"borrado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "doc_archivo" ADD CONSTRAINT "doc_archivo_documento_id_documento_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documento"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documento" ADD CONSTRAINT "documento_carpeta_id_doc_carpeta_id_fk" FOREIGN KEY ("carpeta_id") REFERENCES "public"."doc_carpeta"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documento" ADD CONSTRAINT "documento_fijo_id_pago_fijo_id_fk" FOREIGN KEY ("fijo_id") REFERENCES "public"."pago_fijo"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "doc_archivo_documento_idx" ON "doc_archivo" USING btree ("documento_id");--> statement-breakpoint
CREATE INDEX "documento_carpeta_idx" ON "documento" USING btree ("carpeta_id");--> statement-breakpoint
CREATE INDEX "documento_fijo_idx" ON "documento" USING btree ("fijo_id");--> statement-breakpoint
-- Las carpetas arrancan con los lugares de Pagos, Personal y Auto (después se cambian como quieras).
INSERT INTO "doc_carpeta" ("nombre", "orden") SELECT "nombre", row_number() OVER (ORDER BY "orden", "id") FROM (SELECT DISTINCT ON (lower("nombre")) "nombre", "orden", "id" FROM "pago_lugar" ORDER BY lower("nombre"), "orden", "id") AS l;--> statement-breakpoint
INSERT INTO "doc_carpeta" ("nombre", "orden") SELECT n, (SELECT count(*) FROM "doc_carpeta") + o FROM (VALUES ('Personal', 1), ('Auto', 2)) AS v(n, o) WHERE NOT EXISTS (SELECT 1 FROM "doc_carpeta" WHERE lower("nombre") = lower(n));
