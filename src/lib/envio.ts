/**
 * Cómo se nombra un envío que la tienda no cobra. Si el local terceriza los envíos y la cadetería
 * le cobra el viaje al cliente (`restaurante.envioCobraCadeteria`), un $0 no es "Gratis": el
 * cliente le paga al cadete cuando recibe el pedido.
 */
export const ENVIO_SE_PAGA_AL_CADETE = 'Se paga al cadete'

export function textoEnvioSinCargo(cobraCadeteria?: boolean | null): string {
    return cobraCadeteria ? ENVIO_SE_PAGA_AL_CADETE : 'Gratis'
}

/**
 * «Coordinar el envío»: la dirección cae fuera de todas las zonas pero en la ciudad del local, y
 * el local la tiene habilitada (`restaurante.envioCoordinarFueraZona`). El pedido sale sin envío
 * y el local le pasa el precio al cliente por WhatsApp (`pedido_unificado.envio_a_coordinar`).
 */
export const ENVIO_A_COORDINAR = 'Coordinar el envío'
export const ENVIO_A_COORDINAR_VALOR = 'A coordinar'
export const ENVIO_A_COORDINAR_AYUDA =
    'Tu dirección está fuera de nuestras zonas de delivery. Podés hacer el pedido igual: coordinamos el envío y su precio por WhatsApp.'
