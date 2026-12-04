/**
 * Cómo se nombra un envío que la tienda no cobra. Si el local terceriza los envíos y la cadetería
 * le cobra el viaje al cliente (`restaurante.envioCobraCadeteria`), un $0 no es "Gratis": el
 * cliente le paga al cadete cuando recibe el pedido.
 */
export const ENVIO_SE_PAGA_AL_CADETE = 'Se paga al cadete'

export function textoEnvioSinCargo(cobraCadeteria?: boolean | null): string {
    return cobraCadeteria ? ENVIO_SE_PAGA_AL_CADETE : 'Gratis'
}
