// Error con código HTTP para devolver mensajes claros al usuario.
class ErrorHttp extends Error {
  constructor(mensaje, status = 400, extra = {}) { super(mensaje); this.status = status; this.extra = extra; }
}
module.exports = { ErrorHttp };

