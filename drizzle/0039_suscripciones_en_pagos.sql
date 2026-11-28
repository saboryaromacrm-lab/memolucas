ALTER TABLE "pago_mes" ADD COLUMN "extraido_de" integer;--> statement-breakpoint
ALTER TABLE "suscripcion" ADD COLUMN "alcance" text DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "suscripcion" ADD COLUMN "lugar_id" integer;--> statement-breakpoint
ALTER TABLE "suscripcion" ADD COLUMN "reparto" jsonb;--> statement-breakpoint
ALTER TABLE "suscripcion" ADD COLUMN "categoria" text DEFAULT 'Suscripciones' NOT NULL;--> statement-breakpoint
ALTER TABLE "suscripcion" ADD COLUMN "como_figura" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "pago_mes" ADD CONSTRAINT "pago_mes_extraido_de_tarjeta_resumen_id_fk" FOREIGN KEY ("extraido_de") REFERENCES "public"."tarjeta_resumen"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suscripcion" ADD CONSTRAINT "suscripcion_lugar_id_pago_lugar_id_fk" FOREIGN KEY ("lugar_id") REFERENCES "public"."pago_lugar"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Cada suscripción arranca con la categoría que ya tienen sus pagos (por si «Suscripciones» se renombró o se pasó a otra).
UPDATE "suscripcion" s SET "categoria" = m."categoria"
FROM (SELECT DISTINCT ON ("suscripcion_id") "suscripcion_id", "categoria" FROM "pago_mes" WHERE "suscripcion_id" IS NOT NULL ORDER BY "suscripcion_id", "periodo" DESC, "id" DESC) m
WHERE m."suscripcion_id" = s."id";
