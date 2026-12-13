/**
 * Indica si un error de Prisma es la violación de una restricción única (código P2002).
 *
 * @param error - Error lanzado por Prisma.
 * @returns `true` si se repitió un valor único.
 */
export function isUniqueViolation(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}
