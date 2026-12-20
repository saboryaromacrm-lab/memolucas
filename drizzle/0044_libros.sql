CREATE TABLE "libro" (
	"id" serial PRIMARY KEY NOT NULL,
	"formato" text NOT NULL,
	"archivo" text NOT NULL,
	"huella" text NOT NULL,
	"bytes" integer NOT NULL,
	"datos_cifrados" text NOT NULL,
	"con_portada" boolean DEFAULT false NOT NULL,
	"estante" text DEFAULT 'por_leer' NOT NULL,
	"posicion" jsonb,
	"progreso" double precision DEFAULT 0 NOT NULL,
	"abierto_en" timestamp with time zone,
	"terminado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "libro_marca" (
	"id" serial PRIMARY KEY NOT NULL,
	"libro_id" integer NOT NULL,
	"tipo" text NOT NULL,
	"color" text,
	"posicion" jsonb NOT NULL,
	"progreso" double precision DEFAULT 0 NOT NULL,
	"datos_cifrados" text NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "configuracion" ADD COLUMN "lector" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "libro_marca" ADD CONSTRAINT "libro_marca_libro_id_libro_id_fk" FOREIGN KEY ("libro_id") REFERENCES "public"."libro"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "libro_huella_idx" ON "libro" USING btree ("huella");--> statement-breakpoint
CREATE INDEX "libro_marca_libro_idx" ON "libro_marca" USING btree ("libro_id");