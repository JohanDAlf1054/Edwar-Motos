import { useEffect, useState } from 'react'
import {
  useFieldArray,
  type ErrorOption,
  type FieldArrayPath,
  type FieldPath,
  type FieldValues,
  type UseFormReturn,
} from 'react-hook-form'

/** Error de la API y el campo en el que está. */
type ServerError = { path: string; error: ErrorOption }

/**
 * Reúne los errores de la API (`type: 'server'`) que hay bajo un nodo de los errores del formulario.
 *
 * @param node - Nodo de los errores: un error, un objeto o arreglo que contiene otros, o nada.
 * @param path - Nombre con puntos del campo al que corresponde el nodo.
 * @returns Cada error de la API con su campo; vacío si no hay ninguno.
 */
function listServerErrors(node: unknown, path: string): ServerError[] {
  if (typeof node !== 'object' || node === null) return []

  const { type, message, types } = node as ErrorOption
  if (type === 'server') return [{ path, error: { type, message, types } }]
  // Un error de otro origen: la revalidación de la lista lo vuelve a calcular
  if (typeof type === 'string') return []

  return Object.entries(node).flatMap(([key, child]) => listServerErrors(child, `${path}.${key}`))
}

/**
 * `useFieldArray` para los formularios que reciben errores de la API. Después de agregar, quitar o
 * reordenar elementos, React Hook Form revalida la lista con el esquema y descarta los errores que el
 * esquema no conoce, que son los de la API: este hook los conserva en el elemento al que pertenecen.
 * `update` y `replace` no se tocan, porque cambian los valores rechazados.
 *
 * El esquema del formulario no puede tener comprobaciones asíncronas: los errores se reponen en la
 * tarea siguiente a la revalidación.
 *
 * @param form - Formulario (`useForm`).
 * @param name - Nombre del campo que es una lista.
 * @returns Lo mismo que `useFieldArray`.
 */
export function useFormFieldArray<
  TValues extends FieldValues,
  TName extends FieldArrayPath<TValues>,
  TOutput = TValues,
>(form: UseFormReturn<TValues, unknown, TOutput>, name: TName) {
  const { control, getFieldState, setError } = form
  const array = useFieldArray<TValues, TName, 'id', TOutput>({ control, name })
  const [pendingErrors, setPendingErrors] = useState<ServerError[]>([])

  // Va después del efecto con el que useFieldArray lanza la revalidación de la lista
  useEffect(() => {
    if (pendingErrors.length === 0) return

    const timer = setTimeout(() => {
      for (const { path, error } of pendingErrors) setError(path as FieldPath<TValues>, error)
    })
    return () => clearTimeout(timer)
  }, [pendingErrors, setError])

  /**
   * Envuelve una operación de la lista para anotar los errores de la API que deben sobrevivirle.
   *
   * @param operation - Operación de `useFieldArray` que no cambia los valores de los elementos.
   * @returns La misma operación, que además anota los errores ya movidos a su nueva posición.
   */
  function keepServerErrors<TArgs extends unknown[]>(operation: (...args: TArgs) => void) {
    return (...args: TArgs) => {
      operation(...args)
      // React Hook Form ya movió los errores junto con sus elementos
      setPendingErrors(listServerErrors(getFieldState(name as string as FieldPath<TValues>).error, name))
    }
  }

  return {
    ...array,
    append: keepServerErrors(array.append),
    prepend: keepServerErrors(array.prepend),
    insert: keepServerErrors(array.insert),
    remove: keepServerErrors(array.remove),
    swap: keepServerErrors(array.swap),
    move: keepServerErrors(array.move),
  }
}
