export interface Ingrediente {
    id: number
    nombre: string
}

export interface Agregado {
    id: number
    nombre: string
    precio: string
    grupo?: number
}

export interface Variante {
    id: number
    nombre: string
    precio: string
    /** Sólo variantes primarias: costo de canje propio (null = el del producto, 0 = no se canjea). */
    puntosNecesarios?: number | string | null
}

/** Grupo de variantes del 3er grupo en adelante: misma semántica que la secundaria (una opción
 *  obligatoria, precio adicional al base). `opciones[].precio` puede llegar como number o string. */
export interface GrupoVariantesExtra {
    grupo: number
    titulo: string
    opciones: Variante[]
}

/** Opción elegida de un grupo extra, tal como viaja en el carrito. */
export interface VarianteExtraElegida {
    grupo: number
    id: number
    nombre: string
    precio: string
}

/** Grupos extra con opciones, ordenados por grupo ([] si el producto no tiene). */
export const gruposVariantesExtra = (producto?: Pick<Product, 'gruposVariantesExtra'> | null): GrupoVariantesExtra[] =>
    (Array.isArray(producto?.gruposVariantesExtra) ? producto.gruposVariantesExtra : [])
        .filter((g) => g && Number.isInteger(Number(g.grupo)) && Array.isArray(g.opciones) && g.opciones.length > 0)
        .map((g) => ({ ...g, grupo: Number(g.grupo) }))
        .sort((a, b) => a.grupo - b.grupo)

/** Resuelve ids elegidos contra los grupos extra del producto: `null` si falta un grupo, sobra un
 *  id o hay dos del mismo grupo. Sin grupos extra y sin ids devuelve []. */
export function resolverVariantesExtra(
    producto: Pick<Product, 'gruposVariantesExtra'> | null | undefined,
    ids: readonly number[] | null | undefined
): VarianteExtraElegida[] | null {
    const grupos = gruposVariantesExtra(producto)
    const elegidos = [...new Set(ids ?? [])]
    if (elegidos.length !== (ids ?? []).length) return null
    const resultado: VarianteExtraElegida[] = []
    for (const grupo of grupos) {
        const opciones = grupo.opciones.filter((o) => elegidos.includes(o.id))
        if (opciones.length !== 1) return null
        const o = opciones[0]
        resultado.push({ grupo: grupo.grupo, id: o.id, nombre: o.nombre, precio: String(o.precio) })
    }
    return resultado.length === elegidos.length ? resultado : null
}

export const precioVariantesExtra = (extra?: readonly { precio: string | number }[] | null) =>
    (extra ?? []).reduce((suma, v) => suma + (Number(v.precio) || 0), 0)

export interface ConfiguracionPuntos {
    pesosPorPunto?: number | string | null
    modoAcumulacion?: string | null
}

export interface Product {
    id: number
    nombre: string
    descripcion: string | null
    precio: number | string
    imagenUrl: string | null
    /** Galería opcional: se recorre deslizando la foto del detalle. La portada es `imagenUrl`. */
    imagenesExtra?: string[] | null
    categoria?: string
    ingredientes?: Ingrediente[]
    agregados?: Agregado[]
    agregadosPrimarios?: Agregado[]
    agregadosSecundarios?: Agregado[]
    variantes?: Variante[]
    variantesSecundarias?: Variante[]
    tituloVariantesPrimarias?: string
    tituloVariantesSecundarias?: string
    /** Grupos de variantes 3, 4…: una opción obligatoria por grupo, precio adicional. */
    gruposVariantesExtra?: GrupoVariantesExtra[]
    tituloExtrasPrimarios?: string
    tituloExtrasSecundarios?: string
    permiteNota?: boolean
    tituloNota?: string
    descuento?: number | null
    descuentoFechaFin?: string | null
    esCanjePuntos?: boolean
    intentandoCanjear?: boolean
    puntosNecesarios?: number | string | null
    puntosDisponiblesUsuario?: number
    puntosGanados?: number | string | null
    sistemaPuntos?: boolean
    configuracionPuntos?: ConfiguracionPuntos | null
}
