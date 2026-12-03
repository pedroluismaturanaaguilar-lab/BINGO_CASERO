// Rutas públicas (pantalla del televisor y panel de jugadores). Solo lectura.
const express = require('express');
const db = require('../database');
const cfg = require('../services/config');
const { estadoPublico } = require('../services/estado');
const r = express.Router();

r.get('/health', (q, s) => s.json({ ok: true }));
r.get('/estilo', (q, s) => s.json({ estilo: cfg.infoEstilo().activo }));
r.get('/estado', (q, s) => s.json(estadoPublico()));
r.get('/cartones', (q, s) => {
  s.json(db.prepare(`SELECT c.numero, CASE WHEN c.estado = 'bloqueado' THEN 'bloqueado' WHEN u.estado IS NOT NULL THEN u.estado ELSE 'disponible' END AS estado
    FROM cartones c LEFT JOIN cartones_en_uso u ON u.carton_numero = c.numero ORDER BY c.numero`).all());
});
module.exports = r;

