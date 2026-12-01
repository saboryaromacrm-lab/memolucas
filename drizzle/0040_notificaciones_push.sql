CREATE TABLE "push_dispositivo" (
	"id" serial PRIMARY KEY NOT NULL,
	"huella" text NOT NULL,
	"datos_cifrados" text NOT NULL,
	"nombre" text NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_dispositivo_huella_unique" UNIQUE("huella")
);
--> statement-breakpoint
ALTER TABLE "configuracion" ADD COLUMN "push_clave_publica" text;--> statement-breakpoint
ALTER TABLE "configuracion" ADD COLUMN "push_clave_privada_cifrada" text;