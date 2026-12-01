// ═══════════════════════════════════════════════════════════════════
//  BACKEND EN TIEMPO REAL — CALIFICACIONES Y FIRMAS DE ENTERADO
//  CEB 5/4 "Profr. Rafael Ramírez"
//
//  Carpeta Drive (01_CEB_5-4): 17oBVObp3BfrOw7htI2A8Hj4Q3RzUFwQd
//  Hoja de Cálculo:            1lTSmDHXr3T-nK1iC0s6d6F_Sc8chRGLYZgXlIBTwpBs
//  Carpeta de Firmas (PNG):    1caIpa3RAQFOTkwqSWYF8lLL1f0sk67dq
//
//  INSTRUCCIONES DE DESPLIEGUE (solo 1 vez):
//  1. Abre la hoja Base_Calificaciones_y_Firmas_CEB54 en Google Sheets.
//  2. Ve a Extensiones → Apps Script.
//  3. Borra el código que aparece y pega TODO este archivo.
//  4. Guarda (Ctrl+S / Cmd+S).
//  5. Clic en "Implementar" → "Nueva implementación".
//     - Tipo: Aplicación web
//     - Ejecutar como: Yo (tu cuenta)
//     - Quién tiene acceso: Cualquier usuario
//  6. Autoriza los permisos y copia la URL (/exec) que te genera.
// ═══════════════════════════════════════════════════════════════════

const SHEET_ID          = "1lTSmDHXr3T-nK1iC0s6d6F_Sc8chRGLYZgXlIBTwpBs";
const FIRMAS_FOLDER_ID  = "1caIpa3RAQFOTkwqSWYF8lLL1f0sk67dq";
const TAB_CALIF         = "Calificaciones";
const TAB_FIRMAS        = "Firmas_Enterado";
const DOCENTE_PIN       = "5454"; // Puedes cambiar este PIN cuando gustes

function doGet(e) {
  try {
    const p = (e && e.parameter) || {};
    const action = p.action || "ping";

    if (action === "ping") {
      return _json({ status: "ok", message: "Backend CEB 5/4 activo" });
    }
    if (action === "getStudent") {
      return _json(getStudent_(p.curp));
    }
    if (action === "getDashboard") {
      if (String(p.pin || "") !== DOCENTE_PIN) {
        return _json({ status: "error", message: "PIN docente incorrecto" });
      }
      return _json(getDashboard_());
    }

    return _json({ status: "error", message: "Acción no reconocida: " + action });
  } catch (err) {
    return _json({ status: "error", message: err.message });
  }
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const data = JSON.parse(raw);
    const action = data.action || "";

    if (action === "saveSignature") {
      return _json(saveSignature_(data));
    }
    if (action === "publishGrades") {
      return _json(publishGrades_(data));
    }

    return _json({ status: "error", message: "Acción POST no reconocida: " + action });
  } catch (err) {
    return _json({ status: "error", message: err.message });
  }
}

// ── Consultar un alumno por CURP + sus firmas ───────────────────────
function getStudent_(curpRaw) {
  const curp = String(curpRaw || "").trim().toUpperCase();
  if (!curp) return { status: "error", message: "CURP vacía" };

  const ss = SpreadsheetApp.openById(SHEET_ID);
  const shCalif = ss.getSheetByName(TAB_CALIF);
  const rows = shCalif.getDataRange().getValues();

  let student = null;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[0] || "").trim().toUpperCase() === curp) {
      student = _rowToStudent(r);
      break;
    }
  }

  if (!student) {
    return { status: "not_found", message: "CURP no encontrada en la base en vivo" };
  }

  // Buscar firmas del alumno
  const shFirmas = ss.getSheetByName(TAB_FIRMAS);
  const firmasRows = shFirmas.getDataRange().getValues();
  const firmas = {};
  for (let i = 1; i < firmasRows.length; i++) {
    const fr = firmasRows[i];
    if (String(fr[1] || "").trim().toUpperCase() === curp) {
      const parcial = String(fr[4] || "").trim();
      firmas[parcial] = {
        fecha: String(fr[0] || ""),
        calificacion: fr[5],
        url: String(fr[6] || ""),
        estado: String(fr[7] || "Confirmado")
      };
    }
  }

  student.firmas = firmas;
  return { status: "ok", student: student };
}

// ── Obtener resumen completo para el Panel Docente ──────────────────
function getDashboard_() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const shCalif = ss.getSheetByName(TAB_CALIF);
  const rows = shCalif.getDataRange().getValues();

  const shFirmas = ss.getSheetByName(TAB_FIRMAS);
  const firmasRows = shFirmas.getDataRange().getValues();
  const firmasMap = {};
  for (let i = 1; i < firmasRows.length; i++) {
    const fr = firmasRows[i];
    const c = String(fr[1] || "").trim().toUpperCase();
    if (!firmasMap[c]) firmasMap[c] = {};
    firmasMap[c][String(fr[4] || "").trim()] = String(fr[0] || "");
  }

  const students = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r[0]) continue;
    const st = _rowToStudent(r);
    st.firmas = firmasMap[st.curp] || {};
    students.push(st);
  }

  return { status: "ok", total: students.length, students: students };
}

// ── Guardar firma digital en Drive + Firmas_Enterado ────────────────
function saveSignature_(data) {
  const curp = String(data.curp || "").trim().toUpperCase();
  const nombre = String(data.nombre || "").trim();
  const grupo = String(data.grupo || "").trim();
  const parcial = String(data.parcial || "P2").trim();
  const calif = data.calificacion !== undefined && data.calificacion !== null ? data.calificacion : "";
  const firmaBase64 = String(data.firmaBase64 || "");

  if (!curp || !firmaBase64.startsWith("data:image/png;base64,")) {
    return { status: "error", message: "Datos de firma inválidos" };
  }

  const now = new Date();
  const fechaStr = Utilities.formatDate(now, "America/Mexico_City", "dd/MM/yyyy HH:mm:ss");
  const stamp = Utilities.formatDate(now, "America/Mexico_City", "yyyyMMdd_HHmmss");

  const b64 = firmaBase64.replace(/^data:image\/png;base64,/, "");
  const blob = Utilities.newBlob(Utilities.base64Decode(b64), "image/png", `${grupo}_${curp}_${parcial}_${stamp}.png`);
  const folder = DriveApp.getFolderById(FIRMAS_FOLDER_ID);
  const file = folder.createFile(blob);
  const fileUrl = file.getUrl();

  const ss = SpreadsheetApp.openById(SHEET_ID);
  const shFirmas = ss.getSheetByName(TAB_FIRMAS);
  shFirmas.appendRow([fechaStr, curp, nombre, grupo, parcial, calif, fileUrl, "Confirmado"]);

  return { status: "ok", fecha: fechaStr, firmaUrl: fileUrl, parcial: parcial };
}

// ── Publicar / actualizar calificaciones desde index.html ───────────
function publishGrades_(data) {
  if (String(data.pin || "") !== DOCENTE_PIN) {
    return { status: "error", message: "PIN docente incorrecto" };
  }

  const incoming = data.students || [];
  if (!incoming.length) {
    return { status: "error", message: "No se recibieron alumnos para actualizar" };
  }

  const nowStr = Utilities.formatDate(new Date(), "America/Mexico_City", "dd/MM/yyyy HH:mm:ss");
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sh = ss.getSheetByName(TAB_CALIF);
  const existing = sh.getDataRange().getValues();
  const header = existing[0] ? existing[0].slice() : [];
  const extraHeaders = ["P1_Extra", "P2_Extra", "P3_Extra"];
  extraHeaders.forEach(h => {
    if (header.indexOf(h) === -1) header.push(h);
  });

  // Grupos que vienen en esta carga (solo se reemplazan estos grupos)
  const targetGroups = {};
  incoming.forEach(s => {
    targetGroups[String(s.grupo || "").trim()] = true;
  });

  const keptRows = [];
  for (let i = 1; i < existing.length; i++) {
    const g = String(existing[i][2] || "").trim();
    if (!targetGroups[g]) {
      const rowCopy = existing[i].slice();
      while (rowCopy.length < header.length) rowCopy.push("");
      keptRows.push(rowCopy);
    }
  }

  const n = (v) => (v === null || v === undefined || v === "") ? "" : v;

  const newRows = incoming.map(s => {
    const p1 = s.p1 || {};
    const p2 = s.p2 || {};
    const p3 = s.p3 || {};
    const rowArr = [
      String(s.curp || "").trim().toUpperCase(),
      String(s.nombre || "").trim(),
      String(s.grupo || "").trim(),
      String(s.turno || "").trim(),
      n(s.numero_lista || s.num),
      String(s.asignatura || "Cultura Digital I"),
      n(p1.portafolio !== undefined ? p1.portafolio : p1.w1),
      n(p1.examen !== undefined ? p1.examen : p1.w2),
      n(p1.pec !== undefined ? p1.pec : p1.w3),
      n(p1.total),
      n(p1.faltas),
      n(p2.portafolio !== undefined ? p2.portafolio : p2.w1),
      n(p2.examen !== undefined ? p2.examen : p2.w2),
      n(p2.pec !== undefined ? p2.pec : p2.w3),
      n(p2.total),
      n(p2.faltas),
      n(p3.portafolio !== undefined ? p3.portafolio : p3.w1),
      n(p3.examen !== undefined ? p3.examen : p3.w2),
      n(p3.pec !== undefined ? p3.pec : p3.w3),
      n(p3.total),
      n(p3.faltas),
      n(s.global),
      String(s.estatus || _calcEstatus(s.global)),
      n(s.total_faltas),
      nowStr,
      n(p1.extra !== undefined ? p1.extra : p1.w4),
      n(p2.extra !== undefined ? p2.extra : p2.w4),
      n(p3.extra !== undefined ? p3.extra : p3.w4)
    ];
    while (rowArr.length < header.length) rowArr.push("");
    return rowArr;
  });

  const finalRows = [header].concat(keptRows).concat(newRows);
  sh.clearContents();
  sh.getRange(1, 1, finalRows.length, header.length).setValues(finalRows);

  return {
    status: "ok",
    updatedCount: newRows.length,
    totalCount: finalRows.length - 1,
    grupos: Object.keys(targetGroups).sort(),
    timestamp: nowStr
  };
}

function _calcEstatus(glo) {
  if (glo === null || glo === undefined || glo === "") return "Sin Evaluacion";
  const v = Number(glo);
  if (isNaN(v)) return "Sin Evaluacion";
  if (v < 6) return "Riesgo";
  if (v < 7) return "Alerta";
  return "Satisfactorio";
}

function _rowToStudent(r) {
  const numOrNull = (v) => (v === "" || v === null || v === undefined) ? null : Number(v);
  return {
    curp: String(r[0] || "").trim().toUpperCase(),
    nombre: String(r[1] || "").trim(),
    grupo: String(r[2] || "").trim(),
    turno: String(r[3] || "").trim(),
    numero_lista: numOrNull(r[4]),
    asignatura: String(r[5] || "Cultura Digital I"),
    escuela: "CEB 5/4 Profr. Rafael Ramírez",
    cct: "13DBP0001Z",
    p1: { portafolio: numOrNull(r[6]), examen: numOrNull(r[7]), pec: numOrNull(r[8]), extra: numOrNull(r[25]), total: numOrNull(r[9]), faltas: numOrNull(r[10]) },
    p2: { portafolio: numOrNull(r[11]), examen: numOrNull(r[12]), pec: numOrNull(r[13]), extra: numOrNull(r[26]), total: numOrNull(r[14]), faltas: numOrNull(r[15]) },
    p3: { portafolio: numOrNull(r[16]), examen: numOrNull(r[17]), pec: numOrNull(r[18]), extra: numOrNull(r[27]), total: numOrNull(r[19]), faltas: numOrNull(r[20]) },
    global: numOrNull(r[21]),
    estatus: String(r[22] || "Sin Evaluacion"),
    total_faltas: numOrNull(r[23]) || 0,
    actualizado: String(r[24] || "")
  };
}

function _json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
