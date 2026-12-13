-- RNF03 (HT-03): la contraseña se guarda solo como hash argon2id (ADR-20), nunca en texto plano.
-- Escrito a mano porque Prisma no expresa CHECK. Falla, y no modifica nada, si ya hay un usuario
-- cuyo hash no empieza por $argon2id$. Para revertir, una migración nueva con DROP CONSTRAINT.

ALTER TABLE usuario
  ADD CONSTRAINT usuario_contrasena_hash_argon2id_ck
  CHECK ("contrasenaHash" LIKE '$argon2id$%');
