// Default Apps Script Web App URL (can also be set in the Sheet URL modal)
const DEFAULT_SHEETS_URL = "https://script.google.com/macros/s/AKfycbx6GQvE8fnN9Ck4SS2LZki-fGHsVFfUH52W_Q8j1kZHw8k4frv5iMSp69nIwI_KrjYk4A/exec";
const QR_UNLOCK_STORAGE_KEY = "vwe_qr_scan_unlocked_v2";
const QR_UNLOCK_METHOD_KEY = "vwe_qr_scan_unlock_method_v2";
const GENUINE_SHEET_MSG = "Buy genuine VWE board exam papers";

let sheetsEndpointUrl = localStorage.getItem("vwe_sheets_endpoint") || DEFAULT_SHEETS_URL;
let runtimeGeminiKey = "";
let activeSession = JSON.parse(localStorage.getItem("vwe_session_user") || "null");
let attachedSheets = [];
let qrStream = null;
let qrScanRafId = null;
let lastLiveScanAt = 0;
let previousCornerLock = null;
let consecutiveStableLocks = 0;
let authMode = "login";
let isQrScanUnlocked = localStorage.getItem(QR_UNLOCK_STORAGE_KEY) === "true";
let qrUnlockMethod = localStorage.getItem(QR_UNLOCK_METHOD_KEY) || "VWE QR";
let isScannerProcessing = false;

// Exact 25x25 QR matrix from your paper.html
const VWE_QR_MATRIX = [
  "1111111011001111001111111",
  "1000001000010001001000001",
  "1011101010011100001011101",
  "1011101001111001001011101",
  "1011101001010001101011101",
  "1000001010000110001000001",
  "1111111010101010101111111",
  "0000000001001100000000000",
  "1010011001000101100101011",
  "0110101000010000000011011",
  "1110011110101111000001111",
  "0101010101110100010000110",
  "0001011010111100000001001",
  "0011000100011111100001011",
  "1101011100000001100011111",
  "0100000000100001111100010",
  "0010001111101111111111101",
  "0000000010011111000010011",
  "1111111011111001011110111",
  "1000001000001111000010000",
  "1011101011101111111111011",
  "1011101011100110000010110",
  "1011101010011001000001000",
  "1000001000011001010100111",
  "1111111011101101101011011"
];

window.addEventListener("DOMContentLoaded", () => {
  const paperSel = document.getElementById("paperNumberSelect");
  if (paperSel) {
    for (let i = 1; i <= 19; i++) {
      const opt = document.createElement("option");
      opt.value = `Sample Paper ${i}`;
      opt.textContent = `Paper ${String(i).padStart(2, "0")}`;
      paperSel.appendChild(opt);
    }
  }

  const sheetsInput = document.getElementById("sheetsWebAppUrlInput");
  if (sheetsInput) sheetsInput.value = sheetsEndpointUrl;

  syncQrUnlockUi();
  renderPaperModalAssets();
  runBootLoading();
});

// ==================== QR UNLOCK STATE (AUTHENTIC VWE SHEET) ====================
function unlockScanAccess(method = "VWE QR") {
  isQrScanUnlocked = true;
  qrUnlockMethod = method;
  localStorage.setItem(QR_UNLOCK_STORAGE_KEY, "true");
  localStorage.setItem(QR_UNLOCK_METHOD_KEY, method);
  syncQrUnlockUi();
}

function syncQrUnlockUi() {
  const badge = document.getElementById("qrGateStatusBadge");
  const status = document.getElementById("scannerFlowStatus");
  const hint = document.getElementById("qrScanHint");
  const snapBtn = document.getElementById("qrSnapBtn");

  if (isQrScanUnlocked) {
    if (badge) {
      badge.className = "text-[10px] sm:text-[11px] px-2.5 py-1.5 rounded-xl bg-emerald-950/80 text-emerald-300 border border-emerald-500/40 font-bold flex items-center gap-1.5";
      badge.innerHTML = `<i class="fa-solid fa-lock-open"></i> Auto-Snap Gate Active`;
      badge.title = `Every page requires 4 corners + QR or VWE logo (>=40%) match`;
    }
    if (status) {
      status.textContent = "Auto-snap & dynamic 4-corner alignment active. Every page is verified via edge QR / VWE logo (>=40%) before approving the full sheet for grading.";
    }
    if (hint) {
      hint.textContent = "Hold steady — auto-snaps when 4 corners & VWE edge pass";
      hint.className = "text-[11px] font-bold text-emerald-400";
    }
    if (snapBtn) snapBtn.textContent = "Snap Now";
  } else {
    if (badge) {
      badge.className = "text-[10px] sm:text-[11px] px-2.5 py-1.5 rounded-xl bg-amber-950/80 text-amber-300 border border-amber-500/30 font-bold flex items-center gap-1.5";
      badge.innerHTML = '<i class="fa-solid fa-lock"></i> Edge Gate Active';
      badge.title = "Each page requires 4 corners + VWE QR or VWE logo (>=40%) match";
    }
    if (status) {
      status.innerHTML = "Each page is dynamically aligned via its <strong class=\"text-vwe-300\">4 corners</strong> and auto-snapped once the <strong class=\"text-vwe-300\">VWE QR</strong> or <strong class=\"text-vwe-300\">VWE logo (&ge;40%)</strong> matches. Full middle content is preserved.";
    }
    if (hint) {
      hint.textContent = "Point at sheet — auto-snaps on lock, or tap Scan & Snap";
      hint.className = "text-[11px] text-gray-300";
    }
    if (snapBtn) snapBtn.textContent = "Scan & Snap";
  }
}

// ==================== CUSTOM POPUPS ====================
function showCustomPopup(title, message, isError = false) {
  document.getElementById("popupTitle").textContent = title;
  document.getElementById("popupBody").textContent = message;
  const iconBox = document.getElementById("popupIconBox");
  iconBox.innerHTML = isError
    ? '<i class="fa-solid fa-triangle-exclamation text-rose-400"></i>'
    : '<i class="fa-solid fa-circle-check text-vwe-400"></i>';
  document.getElementById("customPopupModal").classList.remove("hidden");
}

function closeCustomPopup() {
  document.getElementById("customPopupModal").classList.add("hidden");
}

function toggleModal(id, show) {
  document.getElementById(id).classList.toggle("hidden", !show);
}

function saveSheetsUrl() {
  sheetsEndpointUrl = document.getElementById("sheetsWebAppUrlInput").value.trim();
  localStorage.setItem("vwe_sheets_endpoint", sheetsEndpointUrl);
  toggleModal("sheetsConfigModal", false);
  showCustomPopup("Saved", "Google Sheets backend URL saved.");
}

// ==================== LOADING & REQUIRED SIGN-IN GATE ====================
function runBootLoading() {
  const bar = document.getElementById("loadingProgressBar");
  const msg = document.getElementById("loadingMessage");
  const overlay = document.getElementById("loadingOverlay");

  setTimeout(() => { bar.style.width = "60%"; msg.textContent = "Checking Google Sheets session..."; }, 200);
  setTimeout(() => { bar.style.width = "100%"; msg.textContent = "Ready"; }, 500);
  setTimeout(() => {
    overlay.classList.add("opacity-0");
    setTimeout(() => {
      overlay.classList.add("hidden");
      if (activeSession && activeSession.email && activeSession.productKey) {
        updateProfileBanner();
        document.getElementById("authGateScreen").classList.add("hidden");
      } else {
        activeSession = null;
        localStorage.removeItem("vwe_session_user");
        document.getElementById("authGateScreen").classList.remove("hidden");
      }
    }, 350);
  }, 750);
}

function switchAuthTab(mode) {
  authMode = mode;
  const loginBtn = document.getElementById("tabLoginBtn");
  const regBtn = document.getElementById("tabRegisterBtn");
  const keyField = document.getElementById("registerKeyField");
  const submitBtn = document.getElementById("authSubmitBtn");

  if (mode === "login") {
    loginBtn.className = "py-2 rounded-lg bg-vwe-600 text-white transition";
    regBtn.className = "py-2 rounded-lg text-gray-400 hover:text-white transition";
    keyField.classList.add("hidden");
    submitBtn.textContent = "Sign In";
  } else {
    regBtn.className = "py-2 rounded-lg bg-vwe-600 text-white transition";
    loginBtn.className = "py-2 rounded-lg text-gray-400 hover:text-white transition";
    keyField.classList.remove("hidden");
    submitBtn.textContent = "Register w/ Key";
  }
}

async function hashPass(password) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(password));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function postToSheet(payload) {
  if (!sheetsEndpointUrl) {
    throw new Error("Google Sheets Apps Script URL is not set. Open 'Sheet URL' first.");
  }
  const res = await fetch(sheetsEndpointUrl, {
    method: "POST",
    body: JSON.stringify(payload)
  });
  return await res.json();
}

async function submitAuthForm(e) {
  e.preventDefault();
  const email = document.getElementById("authEmailInput").value.trim();
  const pw = document.getElementById("authPasswordInput").value;
  const keyCode = document.getElementById("authKeyInput").value.trim();

  if (!email || !pw) {
    return showCustomPopup("Missing Fields", "Enter both your email and password.", true);
  }
  if (authMode === "register" && !keyCode) {
    return showCustomPopup("Key Required", "A referral or monthly product key is required to register.", true);
  }

  try {
    const passwordHash = await hashPass(pw);
    const data = await postToSheet({
      action: authMode === "register" ? "register" : "login",
      email,
      passwordHash,
      keyCode
    });

    if (!data.ok) {
      return showCustomPopup("Access Denied", data.message || "Authentication failed.", true);
    }

    activeSession = data.user;
    runtimeGeminiKey = data.geminiApiKey || "";
    localStorage.setItem("vwe_session_user", JSON.stringify(activeSession));
    updateProfileBanner();
    document.getElementById("authGateScreen").classList.add("hidden");
  } catch (err) {
    showCustomPopup("Backend Error", err.message, true);
  }
}

function signOutAccount() {
  activeSession = null;
  runtimeGeminiKey = "";
  localStorage.removeItem("vwe_session_user");
  updateProfileBanner();
  switchAuthTab("login");
  document.getElementById("authGateScreen").classList.remove("hidden");
}

function updateProfileBanner() {
  if (!activeSession) {
    document.getElementById("profileEmailText").textContent = "Not Signed In";
    document.getElementById("profilePlanBadge").textContent = "LOCKED";
    document.getElementById("profileKeyMeta").textContent = "Sign in with a valid key to access evaluator";
    document.getElementById("statTotalEvaluations").textContent = "0";
    document.getElementById("statAverageScore").textContent = "0%";
    return;
  }
  document.getElementById("profileEmailText").textContent = activeSession.email;
  document.getElementById("profilePlanBadge").textContent = activeSession.plan || "ACTIVE";
  document.getElementById("profileKeyMeta").textContent = `Key: ${activeSession.productKey} • Expiry: ${activeSession.expiryDate || "PERMANENT"}`;
  document.getElementById("statTotalEvaluations").textContent = activeSession.totalEvaluations || 0;
  document.getElementById("statAverageScore").textContent = `${activeSession.avgScore || 0}%`;
}

// ==================== KEYS, REFERRALS & DUMMY PAYMENT ====================
function openDummyPayModal() {
  toggleModal("subscriptionModal", false);
  toggleModal("dummyPayModal", true);
}

async function redeemKeyForCurrentUser() {
  if (!activeSession) {
    toggleModal("subscriptionModal", false);
    return showCustomPopup("Sign In Required", "Sign in first to apply a key.", true);
  }
  const keyCode = document.getElementById("redeemKeyField").value.trim();
  if (!keyCode) return showCustomPopup("Empty Key", "Enter a referral or monthly key.", true);

  try {
    const res = await postToSheet({ action: "redeemKey", email: activeSession.email, keyCode });
    if (!res.ok) return showCustomPopup("Key Error", res.message, true);

    activeSession.plan = res.plan;
    activeSession.productKey = res.productKey;
    activeSession.expiryDate = res.expiryDate;
    localStorage.setItem("vwe_session_user", JSON.stringify(activeSession));
    updateProfileBanner();
    toggleModal("subscriptionModal", false);
    showCustomPopup("Key Activated", `${res.plan} access active (${res.expiryDate}).`);
  } catch (err) {
    showCustomPopup("Error", err.message, true);
  }
}

async function addReferralKeyToSheet() {
  const masterKey = document.getElementById("adminMasterKeyInput").value.trim();
  const newKey = document.getElementById("newReferralCodeInput").value.trim();
  const keyType = document.getElementById("newReferralTypeSelect").value;
  try {
    const res = await postToSheet({ action: "createKey", masterKey, newKey, keyType });
    showCustomPopup(res.ok ? "Key Added" : "Failed", res.message, !res.ok);
  } catch (err) {
    showCustomPopup("Error", err.message, true);
  }
}

// ==================== PAPER.HTML SHEET MODAL ====================
function openPaperSheetModal() {
  toggleModal("paperSheetModal", true);
}

function renderPaperModalAssets() {
  const qrBox = document.getElementById("modalQrBox");
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 25 25");
  svg.style.width = "100%";
  svg.style.height = "100%";
  svg.style.shapeRendering = "crispEdges";

  VWE_QR_MATRIX.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === "1") {
        const r = document.createElementNS(svgNS, "rect");
        r.setAttribute("x", x);
        r.setAttribute("y", y);
        r.setAttribute("width", 1);
        r.setAttribute("height", 1);
        r.setAttribute("fill", "#000000");
        svg.appendChild(r);
      }
    }
  });
  qrBox.innerHTML = "";
  qrBox.appendChild(svg);

  const linesEl = document.getElementById("modalRuledLines");
  linesEl.innerHTML = "";
  for (let i = 0; i < 21; i++) {
    const line = document.createElement("div");
    line.style.height = "8mm";
    line.style.borderBottom = "0.8pt solid #1a1a1a";
    line.style.width = "100%";
    linesEl.appendChild(line);
  }
}

// ==================== BOOKLET PDF PAGES PREVIEW ====================
function resetBookletStrip() {
  document.getElementById("bookletPagesStrip").classList.add("hidden");
  document.getElementById("bookletThumbsContainer").innerHTML = "";
}

async function previewSelectedBooklet() {
  const pdfPath = document.getElementById("bookletPathSelect").value;
  try {
    const pdf = await pdfjsLib.getDocument(encodeURI(pdfPath)).promise;
    const strip = document.getElementById("bookletPagesStrip");
    const container = document.getElementById("bookletThumbsContainer");
    document.getElementById("bookletPagesTotal").textContent = pdf.numPages;
    strip.classList.remove("hidden");
    container.innerHTML = "";

    const limit = Math.min(pdf.numPages, 15);
    for (let p = 1; p <= limit; p++) {
      const page = await pdf.getPage(p);
      const vp = page.getViewport({ scale: 0.35 });
      const canvas = document.createElement("canvas");
      canvas.width = vp.width;
      canvas.height = vp.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;

      const btn = document.createElement("button");
      btn.className = "shrink-0 w-14 h-16 rounded border border-vwe-500/30 overflow-hidden bg-slate-900 relative";
      btn.innerHTML = `<img src="${canvas.toDataURL("image/jpeg", 0.75)}" class="w-full h-full object-cover"><span class="text-[9px] bg-black/80 text-white absolute bottom-0 inset-x-0">P${p}</span>`;
      btn.onclick = async () => {
        const prepared = await prepareVweSheet(canvas, true);
        if (!prepared.ok) {
          showCustomPopup(GENUINE_SHEET_MSG, prepared.reason || GENUINE_SHEET_MSG, true);
          return;
        }
        addPreparedSheet(`Booklet_P${p}.jpg`, prepared);
      };
      container.appendChild(btn);
    }
  } catch (err) {
    showCustomPopup("Booklet Load Error", `Could not open ${pdfPath}. Verify VWE-MATERIAL/ exists in your repository.`, true);
  }
}

// ==================== VWE GLARE-RESISTANT EDGE DETECTION, 4-CORNER WARP & AUTO-SNAP ====================
const VWE_QR_MATCH_THRESHOLD = 0.68;
const VWE_LOGO_MIN_MATCH_PERCENT = 40;
const ALIGNMENT_OUTPUT_WIDTH = 1485; // 5 px per mm for an A4 landscape page
const ALIGNMENT_OUTPUT_HEIGHT = 1050;
const SHEET_WIDTH_MM = 297;
const SHEET_HEIGHT_MM = 210;
const MIN_SHARPNESS_SCORE = 32;

let cachedAlignmentTemplates = null;
let cachedVweLogoTemplate = null;

function sourceToCanvas(sourceEl, maxDimension = 1800) {
  const sourceWidth = sourceEl.videoWidth || sourceEl.naturalWidth || sourceEl.width;
  const sourceHeight = sourceEl.videoHeight || sourceEl.naturalHeight || sourceEl.height;
  if (!sourceWidth || !sourceHeight) throw new Error("The selected image is not ready to scan.");

  const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sourceWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceHeight * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(sourceEl, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Builds a glare-normalized grayscale buffer (suppresses specular sleeve glare & uneven lighting)
function buildNormalizedGray(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const rgba = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const raw = new Float32Array(w * h);

  // Use luminance weighted slightly toward green/blue to reduce warm specular glare
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) {
    raw[j] = 0.22 * rgba[i] + 0.58 * rgba[i + 1] + 0.20 * rgba[i + 2];
  }

  // Fast integral image for local mean subtraction (handles plastic sleeve glare)
  const stride = w + 1;
  const integral = new Float64Array(stride * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const rawOff = y * w;
    const intOff = (y + 1) * stride;
    const prevOff = y * stride;
    for (let x = 0; x < w; x++) {
      rowSum += raw[rawOff + x];
      integral[intOff + x + 1] = integral[prevOff + x + 1] + rowSum;
    }
  }

  const radius = Math.max(12, Math.round(Math.min(w, h) * 0.045));
  const norm = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * stride + (x1 + 1)] -
        integral[y0 * stride + (x1 + 1)] -
        integral[(y1 + 1) * stride + x0] +
        integral[y0 * stride + x0];
      const localMean = sum / area;
      // Contrast-stretched difference from local background
      const diff = (raw[rowOff + x] - localMean) * 2.1 + 145;
      norm[rowOff + x] = diff < 0 ? 0 : diff > 255 ? 255 : diff;
    }
  }
  return { raw, norm, width: w, height: h };
}

// Laplacian variance sharpness estimate to reject shaky/motion-blurred frames
function measureFrameSharpness(rawGray, w, h) {
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  const step = 2;
  for (let y = 2; y < h - 2; y += step) {
    const off = y * w;
    for (let x = 2; x < w - 2; x += step) {
      const lap =
        4 * rawGray[off + x] -
        rawGray[off + x - 1] -
        rawGray[off + x + 1] -
        rawGray[off - w + x] -
        rawGray[off + w + x];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }
  if (!count) return 0;
  const mean = sum / count;
  return Math.sqrt(Math.max(0, sumSq / count - mean * mean));
}

function createSingleAlignmentTemplate(includeBottomArrow = true) {
  const size = 20;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const s = size / 100;
  const c = 50 * s;

  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = "#000";
  ctx.fillStyle = "#000";
  ctx.lineWidth = 4.2 * s;
  ctx.beginPath();
  ctx.arc(c, c, 32 * s, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 3.6 * s;
  ctx.beginPath();
  ctx.arc(c, c, 18 * s, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(12 * s, c);
  ctx.lineTo(88 * s, c);
  ctx.moveTo(c, 12 * s);
  ctx.lineTo(c, includeBottomArrow ? 88 * s : 78 * s);
  ctx.stroke();

  // Top, Left, Right arrows always present; Bottom arrow optional (supports bottom-clipped aligners)
  const triangles = [
    [[50, 2], [43, 12], [57, 12]],
    [[2, 50], [12, 43], [12, 57]],
    [[98, 50], [88, 43], [88, 57]]
  ];
  if (includeBottomArrow) {
    triangles.push([[50, 98], [43, 88], [57, 88]]);
  }
  triangles.forEach(points => {
    ctx.beginPath();
    ctx.moveTo(points[0][0] * s, points[0][1] * s);
    ctx.lineTo(points[1][0] * s, points[1][1] * s);
    ctx.lineTo(points[2][0] * s, points[2][1] * s);
    ctx.closePath();
    ctx.fill();
  });

  // When bottom arrow is omitted, ignore the bottom 16% rows so clipped page borders don't penalize correlation
  const activeRows = includeBottomArrow ? size : Math.round(size * 0.84);
  const pixels = ctx.getImageData(0, 0, size, activeRows).data;
  const count = size * activeRows;
  const values = new Float32Array(count);
  let sum = 0;
  let sumSq = 0;
  for (let i = 0, j = 0; i < pixels.length; i += 4, j++) {
    const value = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
    values[j] = value;
    sum += value;
    sumSq += value * value;
  }
  return { size, activeRows, values, sum, sumSq, count };
}

function getAlignmentTemplates() {
  if (!cachedAlignmentTemplates) {
    cachedAlignmentTemplates = {
      full: createSingleAlignmentTemplate(true),
      threeArrowBottomClipped: createSingleAlignmentTemplate(false)
    };
  }
  return cachedAlignmentTemplates;
}

function scoreTemplateAt(gray, imageWidth, imageHeight, template, x, y, targetSize) {
  const n = template.count;
  let sumImage = 0;
  let sumImageSq = 0;
  let sumProduct = 0;
  const templateSize = template.size;
  const activeRows = template.activeRows;

  for (let ty = 0; ty < activeRows; ty++) {
    const sy = Math.min(imageHeight - 1, Math.max(0, Math.round(y + (ty + 0.5) * targetSize / templateSize)));
    const rowOffset = sy * imageWidth;
    const templateOffset = ty * templateSize;
    for (let tx = 0; tx < templateSize; tx++) {
      const sx = Math.min(imageWidth - 1, Math.max(0, Math.round(x + (tx + 0.5) * targetSize / templateSize)));
      const imageValue = gray[rowOffset + sx];
      sumImage += imageValue;
      sumImageSq += imageValue * imageValue;
      sumProduct += template.values[templateOffset + tx] * imageValue;
    }
  }

  const templateVariance = template.sumSq - (template.sum * template.sum) / n;
  const imageVariance = sumImageSq - (sumImage * sumImage) / n;
  if (templateVariance <= 0 || imageVariance <= 0) return -1;
  const numerator = sumProduct - (template.sum * sumImage) / n;
  return numerator / Math.sqrt(templateVariance * imageVariance);
}

function findAlignmentMarkers(sourceCanvas, fastMode = false) {
  const maxWidth = fastMode ? 360 : 520;
  const detectorScale = Math.min(1, maxWidth / sourceCanvas.width);
  const detectorCanvas = document.createElement("canvas");
  detectorCanvas.width = Math.max(1, Math.round(sourceCanvas.width * detectorScale));
  detectorCanvas.height = Math.max(1, Math.round(sourceCanvas.height * detectorScale));
  const detectorCtx = detectorCanvas.getContext("2d", { willReadFrequently: true });
  detectorCtx.drawImage(sourceCanvas, 0, 0, detectorCanvas.width, detectorCanvas.height);

  const { raw, norm, width, height } = buildNormalizedGray(detectorCanvas);
  const sharpness = measureFrameSharpness(raw, width, height);
  const minSide = Math.min(width, height);
  const templates = getAlignmentTemplates();
  const sizeRatios = fastMode ? [0.05, 0.065, 0.082] : [0.045, 0.055, 0.068, 0.082, 0.095];

  const regions = {
    tl: { x0: 0, y0: 0, x1: width * 0.52, y1: height * 0.52, allowClippedBottom: false },
    tr: { x0: width * 0.48, y0: 0, x1: width, y1: height * 0.52, allowClippedBottom: false },
    bl: { x0: 0, y0: height * 0.48, x1: width * 0.52, y1: height, allowClippedBottom: true },
    br: { x0: width * 0.48, y0: height * 0.48, x1: width, y1: height, allowClippedBottom: true }
  };
  const found = {};

  for (const [name, region] of Object.entries(regions)) {
    let best = { score: -1, x: 0, y: 0, size: 0, usedThreeArrow: false };
    const candidateTemplates = region.allowClippedBottom
      ? [templates.full, templates.threeArrowBottomClipped]
      : [templates.full];

    for (const ratio of sizeRatios) {
      const size = Math.round(minSide * ratio);
      if (size < 16 || size > minSide * 0.15) continue;
      const step = Math.max(fastMode ? 4 : 3, Math.round(size * (fastMode ? 0.15 : 0.11)));
      const minX = Math.max(0, Math.floor(region.x0));
      const minY = Math.max(0, Math.floor(region.y0));
      const maxX = Math.min(width - size, Math.floor(region.x1 - size));
      const maxY = Math.min(height - size, Math.floor(region.y1 - size));

      for (let y = minY; y <= maxY; y += step) {
        for (let x = minX; x <= maxX; x += step) {
          for (let tIdx = 0; tIdx < candidateTemplates.length; tIdx++) {
            // Slight 0.97 weight on 3-arrow fallback so full 4-arrow wins when unclipped
            const weight = tIdx === 0 ? 1.0 : 0.97;
            const score = scoreTemplateAt(norm, width, height, candidateTemplates[tIdx], x, y, size) * weight;
            if (score > best.score) {
              best = { score, x: x + size / 2, y: y + size / 2, size, usedThreeArrow: tIdx === 1 };
            }
          }
        }
      }
    }

    if (!fastMode && best.size) {
      const radius = Math.max(4, Math.round(best.size * 0.22));
      const refineSize = best.size;
      const activeTemplate = best.usedThreeArrow ? templates.threeArrowBottomClipped : templates.full;
      const weight = best.usedThreeArrow ? 0.97 : 1.0;
      const baseX = Math.round(best.x - refineSize / 2);
      const baseY = Math.round(best.y - refineSize / 2);
      const refineMinX = Math.max(0, baseX - radius);
      const refineMinY = Math.max(0, baseY - radius);
      const refineMaxX = Math.min(width - refineSize, baseX + radius);
      const refineMaxY = Math.min(height - refineSize, baseY + radius);
      for (let y = refineMinY; y <= refineMaxY; y++) {
        for (let x = refineMinX; x <= refineMaxX; x++) {
          const score = scoreTemplateAt(norm, width, height, activeTemplate, x, y, refineSize) * weight;
          if (score > best.score) {
            best = { score, x: x + refineSize / 2, y: y + refineSize / 2, size: refineSize, usedThreeArrow: best.usedThreeArrow };
          }
        }
      }
    }
    found[name] = best;
  }

  const names = ["tl", "tr", "br", "bl"];
  if (names.some(name => !found[name] || found[name].score < 0.43)) {
    return { ok: false, markers: found, sharpness, reason: "All four corner targets were not clearly detected on this page." };
  }

  const tl = found.tl;
  const tr = found.tr;
  const br = found.br;
  const bl = found.bl;
  const horizontalSpan = (Math.hypot(tr.x - tl.x, tr.y - tl.y) + Math.hypot(br.x - bl.x, br.y - bl.y)) / 2;
  const verticalSpan = (Math.hypot(bl.x - tl.x, bl.y - tl.y) + Math.hypot(br.x - tr.x, br.y - tr.y)) / 2;
  const polygonArea = Math.abs(
    tl.x * tr.y + tr.x * br.y + br.x * bl.y + bl.x * tl.y -
    (tl.y * tr.x + tr.y * br.x + br.y * bl.x + bl.y * tl.x)
  ) / 2;
  const areaRatio = polygonArea / (width * height);
  const averageScore = names.reduce((sum, name) => sum + found[name].score, 0) / names.length;
  const horizontalOrderOk = tl.x < tr.x && bl.x < br.x;
  const verticalOrderOk = tl.y < bl.y && tr.y < br.y;

  if (!horizontalOrderOk || !verticalOrderOk || areaRatio < 0.10 || horizontalSpan < minSide * 0.25 || verticalSpan < minSide * 0.25) {
    return { ok: false, markers: found, sharpness, reason: "The four corner targets do not form a complete sheet." };
  }

  const scaleX = sourceCanvas.width / width;
  const scaleY = sourceCanvas.height / height;
  const markers = {};
  names.forEach(name => {
    markers[name] = {
      x: found[name].x * scaleX,
      y: found[name].y * scaleY,
      score: found[name].score,
      size: found[name].size * (scaleX + scaleY) / 2,
      usedThreeArrow: found[name].usedThreeArrow
    };
  });

  return {
    ok: true,
    markers,
    sharpness,
    averageScore,
    horizontalSpan,
    verticalSpan,
    orientation: horizontalSpan >= verticalSpan ? "landscape" : "portrait",
    areaRatio
  };
}

function solveLinearSystem(matrix, vector) {
  const n = vector.length;
  const a = matrix.map((row, index) => row.slice().concat(vector[index]));
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-10) throw new Error("The sheet perspective could not be solved.");
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const divisor = a[col][col];
    for (let k = col; k <= n; k++) a[col][k] /= divisor;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let k = col; k <= n; k++) a[row][k] -= factor * a[col][k];
    }
  }
  return a.map(row => row[n]);
}

function computePerspectiveMap(destinationPoints, sourcePoints) {
  const equations = [];
  const values = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = destinationPoints[i];
    const { x: u, y: v } = sourcePoints[i];
    equations.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    values.push(u);
    equations.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    values.push(v);
  }
  return solveLinearSystem(equations, values);
}

function getCandidateMarkerOrders(detection) {
  const { tl, tr, br, bl } = detection.markers;
  if (detection.orientation === "landscape") {
    return [
      [tl, tr, br, bl],
      [br, bl, tl, tr]
    ];
  }
  // Portrait camera view of a landscape sheet: test both 90-degree rotations
  return [
    [bl, tl, tr, br],
    [tr, br, bl, tl]
  ];
}

function warpAlignedPage(sourceCanvas, orderedMarkers) {
  const output = document.createElement("canvas");
  output.width = ALIGNMENT_OUTPUT_WIDTH;
  output.height = ALIGNMENT_OUTPUT_HEIGHT;
  const outputCtx = output.getContext("2d", { willReadFrequently: true });
  outputCtx.fillStyle = "#fff";
  outputCtx.fillRect(0, 0, output.width, output.height);

  const pxPerMm = output.width / SHEET_WIDTH_MM;
  const destinationMarkers = [
    { x: 14 * pxPerMm, y: 13 * pxPerMm },
    { x: 283 * pxPerMm, y: 13 * pxPerMm },
    { x: 283 * pxPerMm, y: 200.5 * pxPerMm },
    { x: 14 * pxPerMm, y: 200.5 * pxPerMm }
  ];
  const map = computePerspectiveMap(destinationMarkers, orderedMarkers);
  const sourceCtx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  const sourceData = sourceCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height).data;
  const outputImage = outputCtx.createImageData(output.width, output.height);
  const out = outputImage.data;
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;

  for (let y = 0; y < output.height; y++) {
    for (let x = 0; x < output.width; x++) {
      const denominator = map[6] * x + map[7] * y + 1;
      if (Math.abs(denominator) < 1e-8) continue;
      const sx = (map[0] * x + map[1] * y + map[2]) / denominator;
      const sy = (map[3] * x + map[4] * y + map[5]) / denominator;
      if (sx < 0 || sy < 0 || sx >= sw - 1 || sy >= sh - 1) continue;

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const dx = sx - x0;
      const dy = sy - y0;
      const p00 = (y0 * sw + x0) * 4;
      const p10 = p00 + 4;
      const p01 = p00 + sw * 4;
      const p11 = p01 + 4;
      const outIndex = (y * output.width + x) * 4;

      for (let channel = 0; channel < 3; channel++) {
        const top = sourceData[p00 + channel] * (1 - dx) + sourceData[p10 + channel] * dx;
        const bottom = sourceData[p01 + channel] * (1 - dx) + sourceData[p11 + channel] * dx;
        out[outIndex + channel] = Math.round(top * (1 - dy) + bottom * dy);
      }
      out[outIndex + 3] = 255;
    }
  }
  outputCtx.putImageData(outputImage, 0, 0);
  return output;
}

function rotateQrMatrix(matrix, turns) {
  let output = matrix.map(row => row.split(""));
  for (let turn = 0; turn < turns; turn++) {
    const n = output.length;
    const rotated = Array.from({ length: n }, () => Array(n).fill("0"));
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) rotated[x][n - 1 - y] = output[y][x];
    }
    output = rotated;
  }
  return output;
}

// Local adaptive QR module comparison (handles glare gradients across the 25x25 QR)
function qrMatchAtCrop(grayData, canvasWidth, canvasHeight, x, y, size) {
  const moduleValues = new Float32Array(625);
  let index = 0;
  for (let gy = 0; gy < 25; gy++) {
    for (let gx = 0; gx < 25; gx++) {
      const centerX = x + (gx + 0.5) * size / 25;
      const centerY = y + (gy + 0.5) * size / 25;
      const cx = Math.round(centerX);
      const cy = Math.round(centerY);
      let total = 0;
      let samples = 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const sx = cx + ox;
          const sy = cy + oy;
          if (sx < 0 || sy < 0 || sx >= canvasWidth || sy >= canvasHeight) continue;
          total += grayData[sy * canvasWidth + sx];
          samples++;
        }
      }
      moduleValues[index++] = samples ? total / samples : 255;
    }
  }

  // Compute local 5x5 module neighborhood mean so glare on one side doesn't wash out dark modules
  const isDark = new Uint8Array(625);
  for (let gy = 0; gy < 25; gy++) {
    for (let gx = 0; gx < 25; gx++) {
      let localSum = 0;
      let localCount = 0;
      for (let ny = Math.max(0, gy - 3); ny <= Math.min(24, gy + 3); ny++) {
        for (let nx = Math.max(0, gx - 3); nx <= Math.min(24, gx + 3); nx++) {
          localSum += moduleValues[ny * 25 + nx];
          localCount++;
        }
      }
      const localMean = localSum / localCount;
      isDark[gy * 25 + gx] = moduleValues[gy * 25 + gx] < localMean - 4 ? 1 : 0;
    }
  }

  let best = { score: 0, rotation: 0 };
  for (let turns = 0; turns < 4; turns++) {
    const expected = rotateQrMatrix(VWE_QR_MATRIX, turns);
    let matches = 0;
    for (let i = 0; i < 625; i++) {
      const actualDark = isDark[i] === 1;
      const expectedDark = expected[Math.floor(i / 25)][i % 25] === "1";
      if (actualDark === expectedDark) matches++;
    }
    const score = matches / 625;
    if (score > best.score) best = { score, rotation: turns };
  }
  return best;
}

function matchVweQr(alignedGray, width, height) {
  const pxPerMm = width / SHEET_WIDTH_MM;
  const expectedX = Math.round(32.75 * pxPerMm);
  const expectedY = Math.round(3.25 * pxPerMm);
  const expectedSize = Math.round(18 * pxPerMm);
  let best = { score: 0, rotation: 0 };

  for (let size = expectedSize - 6; size <= expectedSize + 6; size += 2) {
    for (let y = expectedY - 10; y <= expectedY + 12; y += 2) {
      for (let x = expectedX - 10; x <= expectedX + 10; x += 2) {
        const result = qrMatchAtCrop(alignedGray, width, height, x, y, size);
        if (result.score > best.score) best = { ...result, x, y, size };
      }
    }
  }
  return { ...best, ok: best.score >= VWE_QR_MATCH_THRESHOLD };
}

// Direct glare-normalized template matcher for the printed italic bold "VWE" wordmark (zero OCR latency)
function getVweLogoTemplate() {
  if (cachedVweLogoTemplate) return cachedVweLogoTemplate;
  const w = 88;
  const h = 40;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#111111";
  ctx.font = "italic 900 31px 'Segoe UI', Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("VWE", w / 2, h / 2 + 1);

  const rgba = ctx.getImageData(0, 0, w, h).data;
  const values = new Float32Array(w * h);
  let sum = 0;
  let sumSq = 0;
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) {
    const v = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    values[j] = v;
    sum += v;
    sumSq += v * v;
  }
  cachedVweLogoTemplate = { w, h, values, sum, sumSq, count: w * h };
  return cachedVweLogoTemplate;
}

function matchVweLogoTemplate(alignedNormGray, width, height) {
  const tpl = getVweLogoTemplate();
  const pxPerMm = width / SHEET_WIDTH_MM;
  // In paper.html header (height 26mm, padding 0 32mm), VWE sits on the right side ~226..265mm, y ~4..22mm
  const baseCenterX = Math.round(246 * pxPerMm);
  const baseCenterY = Math.round(13 * pxPerMm);
  const baseW = Math.round(36 * pxPerMm);
  const baseH = Math.round(16 * pxPerMm);

  const tplVar = tpl.sumSq - (tpl.sum * tpl.sum) / tpl.count;
  let bestCorr = -1;

  const scales = [0.88, 0.96, 1.04, 1.12];
  for (const sc of scales) {
    const targetW = Math.round(baseW * sc);
    const targetH = Math.round(baseH * sc);
    const minX = Math.max(0, baseCenterX - Math.round(targetW / 2) - Math.round(10 * pxPerMm));
    const maxX = Math.min(width - targetW, baseCenterX - Math.round(targetW / 2) + Math.round(10 * pxPerMm));
    const minY = Math.max(0, baseCenterY - Math.round(targetH / 2) - Math.round(6 * pxPerMm));
    const maxY = Math.min(height - targetH, baseCenterY - Math.round(targetH / 2) + Math.round(8 * pxPerMm));

    for (let y = minY; y <= maxY; y += 3) {
      for (let x = minX; x <= maxX; x += 3) {
        let sumImg = 0;
        let sumImgSq = 0;
        let sumProd = 0;
        for (let ty = 0; ty < tpl.h; ty++) {
          const sy = Math.min(height - 1, Math.max(0, Math.round(y + (ty + 0.5) * targetH / tpl.h)));
          const rowOff = sy * width;
          const tplOff = ty * tpl.w;
          for (let tx = 0; tx < tpl.w; tx++) {
            const sx = Math.min(width - 1, Math.max(0, Math.round(x + (tx + 0.5) * targetW / tpl.w)));
            const iv = alignedNormGray[rowOff + sx];
            sumImg += iv;
            sumImgSq += iv * iv;
            sumProd += tpl.values[tplOff + tx] * iv;
          }
        }
        const imgVar = sumImgSq - (sumImg * sumImg) / tpl.count;
        if (imgVar <= 0 || tplVar <= 0) continue;
        const corr = (sumProd - (tpl.sum * sumImg) / tpl.count) / Math.sqrt(tplVar * imgVar);
        if (corr > bestCorr) bestCorr = corr;
      }
    }
  }

  // Map normalized cross-correlation (0.20..0.75) to intuitive 0..100% match score
  const matchPercent = Math.max(0, Math.min(100, Math.round(((bestCorr - 0.14) / 0.56) * 100)));
  return {
    ok: matchPercent >= VWE_LOGO_MIN_MATCH_PERCENT,
    matchPercent,
    correlation: Number(bestCorr.toFixed(3))
  };
}

// Enforces per-page edge approval (4 corners + QR or VWE logo >= 40%) and returns the full aligned page
async function prepareVweSheet(sourceEl, _requireVerification = true, options = {}) {
  const { checkSharpness = false } = options;
  const sourceCanvas = sourceEl instanceof HTMLCanvasElement
    ? sourceEl
    : sourceToCanvas(sourceEl, 1800);
  const detection = findAlignmentMarkers(sourceCanvas, false);

  if (checkSharpness && detection.sharpness < MIN_SHARPNESS_SCORE) {
    return {
      ok: false,
      blurry: true,
      reason: "Frame is slightly blurry from hand movement. Hold steady for a crisp scan."
    };
  }

  if (!detection.ok) {
    return {
      ok: false,
      reason: "Page denied: could not detect all four corner aligners on this sheet. Keep all four corners visible and try again."
    };
  }

  const orders = getCandidateMarkerOrders(detection);
  const alignedCandidates = [];

  for (const orderedMarkers of orders) {
    try {
      const aligned = warpAlignedPage(sourceCanvas, orderedMarkers);
      const { norm } = buildNormalizedGray(aligned);
      const qr = matchVweQr(norm, aligned.width, aligned.height);
      const logo = matchVweLogoTemplate(norm, aligned.width, aligned.height);
      alignedCandidates.push({ aligned, qr, logo, orderedMarkers });
      if (qr.ok && logo.ok) break;
    } catch (error) {
      console.warn("Page alignment attempt failed:", error);
    }
  }

  if (!alignedCandidates.length) {
    return {
      ok: false,
      reason: "Page denied: four corner targets were found, but perspective straightening failed. Retake the page cleanly."
    };
  }

  // Rank candidates by combined QR + VWE logo match so the true upright orientation always wins
  alignedCandidates.sort((a, b) => {
    const scoreA = a.qr.score * 100 + a.logo.matchPercent;
    const scoreB = b.qr.score * 100 + b.logo.matchPercent;
    return scoreB - scoreA;
  });

  const best = alignedCandidates[0];
  const qrPercent = Math.round(best.qr.score * 100);
  const logoPercent = best.logo.matchPercent;

  // Approve if either the 25x25 QR matrix matches OR the VWE wordmark matches >= 40% (with all 4 corners locked)
  if (best.qr.ok || best.logo.ok) {
    const methodLabel = best.qr.ok && best.logo.ok
      ? `QR ${qrPercent}% + VWE ${logoPercent}%`
      : best.qr.ok
        ? `VWE QR ${qrPercent}%`
        : `VWE logo ${logoPercent}%`;

    return {
      ok: true,
      canvas: best.aligned,
      verified: true,
      verificationMethod: methodLabel,
      scanMeta: {
        aligned: true,
        cornerCount: 4,
        alignmentConfidence: Math.round(detection.averageScore * 100),
        qrMatch: qrPercent,
        logoMatch: logoPercent,
        verificationMethod: methodLabel,
        qualityLabel: "4/4 corners aligned · Full page"
      }
    };
  }

  return {
    ok: false,
    reason: `Page denied: VWE QR match was ${qrPercent}% and VWE logo match was ${logoPercent}% (minimum ${VWE_LOGO_MIN_MATCH_PERCENT}% required on every page).`
  };
}

function formatScanMetric(scanMeta = {}) {
  if (!scanMeta.aligned) return "Denied / unaligned";
  const alignment = Number(scanMeta.alignmentConfidence || 0);
  const method = scanMeta.verificationMethod || "Approved";
  return `Approved · 4/4 corners · ${alignment}% align · ${method}`;
}

// ==================== CAMERA SCANNER WITH LIVE AUTO-SNAP ====================
function updateLiveCornerOverlay(detection, statusHint = "") {
  const modal = document.getElementById("qrCameraModal");
  if (!modal) return;
  const circles = modal.querySelectorAll(".aspect-\\[4\\/3\\] > div > span.rounded-full");
  const keys = ["tl", "tr", "bl", "br"];
  let lockedCount = 0;
  circles.forEach((el, idx) => {
    const key = keys[idx];
    const marker = detection && detection.markers && detection.markers[key];
    const locked = Boolean(marker && marker.score >= 0.43);
    if (locked) lockedCount++;
    el.className = locked
      ? "h-7 w-7 rounded-full border-2 border-emerald-400 bg-emerald-400/25 shadow-[0_0_16px_rgba(52,211,153,0.85)] transition-all"
      : "h-7 w-7 rounded-full border-2 border-amber-300/70 bg-black/20 transition-all";
  });

  const hint = document.getElementById("qrScanHint");
  if (hint && !isScannerProcessing) {
    if (statusHint) {
      hint.textContent = statusHint;
      hint.className = "text-[11px] font-bold text-emerald-400";
    } else if (lockedCount === 4) {
      hint.textContent = "4/4 corners locked — holding steady to auto-snap…";
      hint.className = "text-[11px] font-bold text-emerald-400";
    } else {
      hint.textContent = `Corners locked: ${lockedCount}/4 — fit all 4 corner targets`;
      hint.className = "text-[11px] text-gray-300";
    }
  }
}

function areCornersStable(prevMarkers, nextMarkers, maxDriftPx = 14) {
  if (!prevMarkers || !nextMarkers) return false;
  return ["tl", "tr", "br", "bl"].every(k => {
    const a = prevMarkers[k];
    const b = nextMarkers[k];
    if (!a || !b) return false;
    return Math.hypot(a.x - b.x, a.y - b.y) <= maxDriftPx;
  });
}

function stopQrAutoLoop() {
  if (qrScanRafId) {
    cancelAnimationFrame(qrScanRafId);
    qrScanRafId = null;
  }
  previousCornerLock = null;
  consecutiveStableLocks = 0;
  updateLiveCornerOverlay(null);
}

function startQrAutoLoop() {
  stopQrAutoLoop();
  const tick = async (now) => {
    if (!qrStream) return;
    if (isScannerProcessing) {
      qrScanRafId = requestAnimationFrame(tick);
      return;
    }
    const video = document.getElementById("qrVideoEl");
    if (video && video.readyState >= 2 && now - lastLiveScanAt >= 150) {
      lastLiveScanAt = now;
      try {
        const previewCanvas = sourceToCanvas(video, 720);
        const det = findAlignmentMarkers(previewCanvas, true);
        if (!det.ok) {
          previousCornerLock = null;
          consecutiveStableLocks = 0;
          updateLiveCornerOverlay(det);
        } else if (det.sharpness < MIN_SHARPNESS_SCORE) {
          consecutiveStableLocks = 0;
          updateLiveCornerOverlay(det, "4/4 corners found — hold steady (reducing blur)…");
        } else {
          if (areCornersStable(previousCornerLock, det.markers, 16)) {
            consecutiveStableLocks++;
          } else {
            consecutiveStableLocks = 1;
          }
          previousCornerLock = det.markers;
          updateLiveCornerOverlay(det, `4/4 corners locked (${consecutiveStableLocks}/2) — auto-snapping…`);

          // Auto-snap once 2 consecutive sharp frames lock onto the 4 corners
          if (consecutiveStableLocks >= 2) {
            consecutiveStableLocks = 0;
            await attemptQrGatedCapture(true);
            return;
          }
        }
      } catch (_) {
        // Ignore transient frame read issues
      }
    }
    qrScanRafId = requestAnimationFrame(tick);
  };
  qrScanRafId = requestAnimationFrame(tick);
}

async function openQrCamera() {
  syncQrUnlockUi();
  toggleModal("qrCameraModal", true);
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera access is not supported by this browser. Use HTTPS or upload a sheet image.");
    }
    qrStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1440 }
      }
    });
    const video = document.getElementById("qrVideoEl");
    video.srcObject = qrStream;
    video.onloadedmetadata = () => startQrAutoLoop();
  } catch (err) {
    closeQrCamera();
    showCustomPopup("Camera Error", "Unable to access camera: " + err.message, true);
  }
}

function closeQrCamera() {
  stopQrAutoLoop();
  if (qrStream) {
    qrStream.getTracks().forEach(track => track.stop());
    qrStream = null;
  }
  const video = document.getElementById("qrVideoEl");
  if (video) video.srcObject = null;
  toggleModal("qrCameraModal", false);
}

function addPreparedSheet(name, prepared) {
  const dataUrl = compressCanvasToJpeg(prepared.canvas);
  attachedSheets.push({
    name,
    base64: dataUrl.split(",")[1],
    mimeType: "image/jpeg",
    preview: dataUrl,
    qrVerified: Boolean(prepared.verified),
    verificationMethod: prepared.verificationMethod || "Edge Approved",
    scanMeta: prepared.scanMeta || {}
  });
  renderAttachedSheets();
}

async function attemptQrGatedCapture(isAutoTriggered = false) {
  if (isScannerProcessing) return;
  const video = document.getElementById("qrVideoEl");
  if (!video || !video.videoWidth || !video.videoHeight) {
    if (!isAutoTriggered) {
      showCustomPopup("Camera Loading", "Wait a moment for the camera feed to start.", true);
    }
    return;
  }

  isScannerProcessing = true;
  const snapBtn = document.getElementById("qrSnapBtn");
  const hint = document.getElementById("qrScanHint");
  if (snapBtn) {
    snapBtn.disabled = true;
    snapBtn.textContent = isAutoTriggered ? "Auto-Snapping…" : "Checking…";
    snapBtn.classList.add("opacity-60", "cursor-wait");
  }
  if (hint) hint.textContent = "Verifying 4 corners + QR / VWE logo (>=40%)…";

  try {
    const prepared = await prepareVweSheet(video, true, { checkSharpness: isAutoTriggered });
    if (!prepared.ok) {
      // If auto-snap failed due to transient motion/glare, keep camera open and retry smoothly
      if (isAutoTriggered) {
        if (hint) {
          hint.textContent = prepared.reason || "Adjust angle slightly to reduce glare…";
          hint.className = "text-[11px] font-bold text-amber-300";
        }
        return;
      }
      closeQrCamera();
      showCustomPopup(GENUINE_SHEET_MSG, prepared.reason || GENUINE_SHEET_MSG, true);
      return;
    }
    if (!isQrScanUnlocked) unlockScanAccess(prepared.verificationMethod);
    addPreparedSheet(`Paper_Sheet_${attachedSheets.length + 1}.jpg`, prepared);
    closeQrCamera();
  } catch (error) {
    if (!isAutoTriggered) {
      showCustomPopup("Scan Failed", error.message || "The sheet could not be processed.", true);
    }
  } finally {
    isScannerProcessing = false;
    if (snapBtn) {
      snapBtn.disabled = false;
      snapBtn.textContent = isQrScanUnlocked ? "Snap Now" : "Scan & Snap";
      snapBtn.classList.remove("opacity-60", "cursor-wait");
    }
  }
}

// ==================== FILE UPLOAD & PDF PAGE PREPARATION ====================
function handleUploadBoxClick() {
  document.getElementById("sheetFileInput").click();
}

function compressCanvasToJpeg(src) {
  const maxDim = 1600;
  let w = src.width || src.videoWidth;
  let h = src.height || src.videoHeight;
  if (w > maxDim || h > maxDim) {
    if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
    else { w = Math.round((w * maxDim) / h); h = maxDim; }
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(src, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.88);
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Could not open ${file.name}.`));
    };
    image.src = objectUrl;
  });
}

async function renderPdfPageCanvas(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1.7 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
  return canvas;
}

async function prepareAndAttachSource(name, source) {
  const prepared = await prepareVweSheet(source, true);
  if (!prepared.ok) return prepared;
  if (!isQrScanUnlocked) unlockScanAccess(prepared.verificationMethod);
  addPreparedSheet(name, prepared);
  return prepared;
}

async function processSheetFiles(files) {
  const fileList = Array.from(files || []);
  if (!fileList.length) return;
  const input = document.getElementById("sheetFileInput");

  for (const file of fileList) {
    try {
      if (file.type === "application/pdf") {
        const buffer = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
        if (!pdf.numPages) throw new Error(`${file.name} contains no pages.`);

        const deniedPages = [];
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
          const pageCanvas = await renderPdfPageCanvas(pdf, pageNumber);
          const pageResult = await prepareAndAttachSource(`${file.name} · Page ${pageNumber}`, pageCanvas);
          if (!pageResult.ok) {
            deniedPages.push(`P${pageNumber}: ${pageResult.reason}`);
          }
        }
        if (deniedPages.length) {
          showCustomPopup(
            GENUINE_SHEET_MSG,
            `Some pages in ${file.name} were denied by edge verification:\n${deniedPages.join("\n")}`,
            true
          );
        }
      } else if (file.type.startsWith("image/")) {
        const image = await loadImageFile(file);
        const result = await prepareAndAttachSource(file.name, image);
        if (!result.ok) showCustomPopup(GENUINE_SHEET_MSG, result.reason || GENUINE_SHEET_MSG, true);
      } else {
        showCustomPopup("Unsupported File", `Choose an image or PDF file: ${file.name}`, true);
      }
    } catch (error) {
      showCustomPopup("Sheet Import Failed", error.message || `Could not process ${file.name}.`, true);
    }
  }
  if (input) input.value = "";
}

function handleSheetFiles(e) {
  processSheetFiles(e.target.files);
}

function renderAttachedSheets() {
  const grid = document.getElementById("attachedGrid");
  const box = document.getElementById("attachedSheetsBox");
  document.getElementById("attachedCount").textContent = attachedSheets.length;
  grid.innerHTML = "";
  box.classList.toggle("hidden", attachedSheets.length === 0);

  attachedSheets.forEach((item, idx) => {
    const div = document.createElement("div");
    div.className = "relative rounded-lg overflow-hidden border border-vwe-500/30 bg-slate-900";
    const image = document.createElement("img");
    image.src = item.preview;
    image.alt = `Attached answer sheet ${idx + 1}`;
    image.className = "w-full h-20 object-cover";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "✕";
    remove.title = "Remove sheet";
    remove.className = "absolute top-1 right-1 bg-black/80 text-white w-5 h-5 rounded-full text-[10px]";
    remove.onclick = () => {
      attachedSheets.splice(idx, 1);
      renderAttachedSheets();
    };
    const meta = document.createElement("div");
    meta.className = "px-1.5 py-1 text-[9px] leading-tight text-vwe-200 bg-slate-950/90 truncate";
    meta.textContent = formatScanMetric(item.scanMeta);
    div.append(image, remove, meta);
    grid.appendChild(div);
  });
}

function clearAttachedSheets() {
  attachedSheets = [];
  document.getElementById("sheetFileInput").value = "";
  renderAttachedSheets();
}

// ==================== EVALUATION ====================
async function startEvaluation() {
  if (!activeSession || !activeSession.productKey) {
    return showCustomPopup("Sign In Required", "Sign in with a valid key before evaluating.", true);
  }
  if (!runtimeGeminiKey) {
    return showCustomPopup("API Key Missing", "Ensure GEMINI_API_KEY is set in your Google Apps Script backend and sign in again.", true);
  }
  if (attachedSheets.length === 0) {
    return showCustomPopup("No Approved Sheet Attached", "Scan or upload a VWE sheet whose 4 corners and QR/VWE mark (>=40%) pass edge verification.", true);
  }
  const unapproved = attachedSheets.find(s => !s.qrVerified);
  if (unapproved) {
    return showCustomPopup(GENUINE_SHEET_MSG, `Unapproved page found (${unapproved.name}). Every page must pass edge verification before evaluation.`, true);
  }

  const bookletSelect = document.getElementById("bookletPathSelect");
  const subject = bookletSelect.options[bookletSelect.selectedIndex].dataset.subject;
  const paper = document.getElementById("paperNumberSelect").value;
  const model = document.getElementById("geminiModelSelect").value;
  const mode = document.getElementById("markingModeSelect").value;
  const maxMarks = document.getElementById("customMaxMarks").value.trim();
  const notes = document.getElementById("questionNotesInput").value.trim();

  document.getElementById("reportEmptyState").classList.add("hidden");
  document.getElementById("reportResultState").classList.add("hidden");
  document.getElementById("reportLoadingState").classList.remove("hidden");

  const t0 = performance.now();
  const timer = setInterval(() => {
    document.getElementById("evalElapsedText").textContent = `${((performance.now() - t0) / 1000).toFixed(1)}s`;
  }, 100);

  const systemPrompt = `You are VWE Evaluator™, a CBSE Class 10 Board Examiner.
Evaluate the student's full answer sheet (including all middle content) against CBSE step-marking rules for ${subject} (${paper}) in ${mode.toUpperCase()} mode.
Return ONLY valid JSON:
{
  "transcription": "String",
  "marksAwarded": Number,
  "maxMarks": Number,
  "percentage": Number,
  "grade": "String",
  "stepsBreakdown": [{ "stepNumber": Number, "description": "String", "marksAllocated": Number, "marksGiven": Number, "status": "correct"|"partial"|"incorrect", "comment": "String" }],
  "strengths": ["String"],
  "deductionsAndMissingPoints": ["String"],
  "officialCbseModelAnswer": "String"
}`;

  const scanMetrics = attachedSheets.map((sheet, index) => {
    const meta = sheet.scanMeta || {};
    return `Page ${index + 1}: ${formatScanMetric(meta)}; QR match ${meta.qrMatch ?? "not recorded"}%; VWE logo match ${meta.logoMatch ?? "not recorded"}%; image ${sheet.name}`;
  }).join("\n");

  let promptText = `Booklet: ${bookletSelect.value}\nSubject: ${subject}\nPaper: ${paper}\nMode: ${mode}\n`;
  promptText += `Capture / alignment metrics (quality metadata only; do not award marks based on these numbers):\n${scanMetrics}\n`;
  promptText += `Evaluate all visible student work across the entire page. If any writing is unclear after alignment, identify the uncertain portion rather than guessing.\n`;
  if (maxMarks) promptText += `Max Marks: ${maxMarks}\n`;
  if (notes) promptText += `Notes: ${notes}\n`;

  const parts = [{ text: promptText }];
  attachedSheets.forEach(s => parts.push({ inlineData: { mimeType: s.mimeType, data: s.base64 } }));

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${runtimeGeminiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        systemInstruction: { parts: [{ text: systemPrompt }] },
        generationConfig: { responseMimeType: "application/json", temperature: 0.1 }
      })
    });

    const raw = await res.json();
    clearInterval(timer);
    if (raw.error) throw new Error(raw.error.message);

    const parsed = JSON.parse(raw.candidates[0].content.parts[0].text);
    const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
    renderEvaluationReport(parsed, subject, elapsed, scanMetrics);

    const sheetUpdate = await postToSheet({
      action: "saveEvaluation",
      email: activeSession.email,
      subject,
      paper,
      marksAwarded: parsed.marksAwarded,
      maxMarks: parsed.maxMarks,
      percentage: parsed.percentage,
      grade: parsed.grade
    });
    if (sheetUpdate.ok && sheetUpdate.totalEvaluations !== undefined) {
      activeSession.totalEvaluations = sheetUpdate.totalEvaluations;
      activeSession.avgScore = sheetUpdate.avgScore;
      localStorage.setItem("vwe_session_user", JSON.stringify(activeSession));
      updateProfileBanner();
    }
  } catch (err) {
    clearInterval(timer);
    document.getElementById("reportLoadingState").classList.add("hidden");
    document.getElementById("reportEmptyState").classList.remove("hidden");
    showCustomPopup("Evaluation Failed", err.message, true);
  }
}

function renderEvaluationReport(data, subject, elapsed, scanMetrics = "") {
  document.getElementById("reportLoadingState").classList.add("hidden");
  document.getElementById("reportResultState").classList.remove("hidden");

  document.getElementById("resSubjectBadge").textContent = subject.split("(")[0].trim();
  document.getElementById("resTimeBadge").textContent = `${elapsed}s`;
  const scanMetricBox = document.getElementById("resScanMetrics");
  if (scanMetricBox) scanMetricBox.textContent = scanMetrics || "No scan metadata available.";
  document.getElementById("resMarksAwarded").textContent = data.marksAwarded ?? 0;
  document.getElementById("resMaxMarks").textContent = data.maxMarks ?? 0;

  const pct = data.percentage ?? Math.round(((data.marksAwarded || 0) / (data.maxMarks || 1)) * 100);
  document.getElementById("resPercentCircle").textContent = `${pct}%`;
  document.getElementById("resGradeText").textContent = `Grade: ${data.grade || "Graded"}`;
  document.getElementById("resTranscription").textContent = data.transcription || "-";

  const stepsBox = document.getElementById("resStepsList");
  stepsBox.innerHTML = "";
  (data.stepsBreakdown || []).forEach(st => {
    const col = st.status === "correct" ? "emerald" : st.status === "partial" ? "amber" : "rose";
    stepsBox.innerHTML += `
      <div class="p-3 rounded-xl border border-vwe-500/25 bg-slate-950/70 space-y-1">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold text-white">Step ${st.stepNumber}: ${st.description}</span>
          <span class="px-2 py-0.5 rounded bg-${col}-950 text-${col}-300 border border-${col}-500/30 text-[10px] font-bold">+${st.marksGiven}/${st.marksAllocated}</span>
        </div>
        <p class="text-[11px] text-gray-400 italic">${st.comment || ""}</p>
      </div>`;
  });

  document.getElementById("resStrengthsList").innerHTML = (data.strengths || ["Attempted"]).map(x => `<li>${x}</li>`).join("");
  document.getElementById("resDeductionsList").innerHTML = (data.deductionsAndMissingPoints || ["None"]).map(x => `<li>${x}</li>`).join("");
  document.getElementById("resModelAnswer").textContent = data.officialCbseModelAnswer || "N/A";
}

function exportReportPdf() {
  html2pdf().set({
    margin: 0.4,
    filename: "VWE_Board_Report.pdf",
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { scale: 2, backgroundColor: "#060d09" },
    jsPDF: { unit: "in", format: "a4", orientation: "portrait" }
  }).from(document.getElementById("reportPrintableArea")).save();
}

function copyReportText() {
  navigator.clipboard.writeText(document.getElementById("reportPrintableArea").innerText);
  showCustomPopup("Copied", "Evaluation report copied to clipboard.");
}
