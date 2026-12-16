-- Cada pago es el completo salvo que se diga que es una parte: lo que quedó «en parte» por pagar menos que lo cargado pasa a pagado.
UPDATE "pago_mes" SET "estado" = 'pagado' WHERE "estado" = 'parcial';
