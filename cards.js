(function (global) {
  'use strict';

  const CATEGORIES = [
    { name: 'Supermercado y Almacén', color: '#10b981' },
    { name: 'Gastronomía y Delivery', color: '#f59e0b' },
    { name: 'Transporte y Combustible', color: '#3b82f6' },
    { name: 'Servicios y Suscripciones', color: '#8b5cf6' },
    { name: 'Salud y Farmacia', color: '#ec4899' },
    { name: 'Indumentaria y Compras', color: '#06b6d4' },
    { name: 'Impuestos y Cargos', color: '#64748b' },
    { name: 'Otros', color: '#94a3b8' }
  ];

  const CATEGORY_KEYWORDS = [
    {
      cat: 'Supermercado y Almacén',
      words: [
        'coto', 'carrefour', 'jumbo', 'disco', 'vea', 'dia ', 'supermercado', 'changomas',
        'makro', 'vital', 'almacen', 'autoservicio', 'verduleria', 'carniceria', 'panaderia',
        'walmart', 'hiper', 'mayorista', 'dietetica', 'fiambreria'
      ]
    },
    {
      cat: 'Gastronomía y Delivery',
      words: [
        'pedidosya', 'pedidos ya', 'rappi', 'mcdonald', 'burger', 'starbucks', 'mostaza',
        'wendy', 'subway', 'cafe', 'coffee', 'restaur', 'parrilla', 'pizzeria', 'pizza',
        'heladeria', 'freddo', 'grido', 'bar ', 'cerveceria', 'bistro', 'havanna', 'sushi'
      ]
    },
    {
      cat: 'Transporte y Combustible',
      words: [
        'ypf', 'shell', 'axion', 'puma', 'petrobras', 'combustible', 'nafta', 'estacion',
        'uber', 'cabify', 'didi', 'sube', 'peaje', 'autopista', 'ausa', 'estacionamiento',
        'cochera', 'aerolineas', 'flybondi', 'jetsmart', 'despegar', 'tren', 'pasaje'
      ]
    },
    {
      cat: 'Servicios y Suscripciones',
      words: [
        'netflix', 'spotify', 'youtube', 'disney', 'hbo', 'max', 'prime video', 'amazon prime',
        'apple', 'google', 'icloud', 'chatgpt', 'openai', 'microsoft', 'adobe', 'flow',
        'telecentro', 'personal', 'movistar', 'claro', 'edenor', 'edesur', 'metrogas',
        'aysa', 'seguro', 'zurich', 'sancor', 'fed patronal', 'allianz', 'cablevision'
      ]
    },
    {
      cat: 'Salud y Farmacia',
      words: [
        'farmacity', 'farmacia', 'simplicity', 'osde', 'swiss medical', 'galeno', 'omint',
        'medife', 'clinica', 'sanatorio', 'hospital', 'odont', 'laboratorio', 'optica', 'medico'
      ]
    },
    {
      cat: 'Indumentaria y Compras',
      words: [
        'mercadolibre', 'mercado libre', 'merpago', 'zara', 'nike', 'adidas', 'puma store',
        'dexter', 'stock center', 'fravega', 'megatone', 'cetrogar', 'musimundo', 'garbarino',
        'sodimac', 'easy', 'homecenter', 'ropa', 'zapateria', 'indumentaria', 'tienda', 'shopping'
      ]
    },
    {
      cat: 'Impuestos y Cargos',
      words: [
        'iva', 'percepcion', 'impuesto', 'sellos', 'afip', 'arba', 'agip', 'comision',
        'mantenimiento', 'interes', 'rg 4815', 'rg 5463', 'pais', 'dbcr', 'tasa'
      ]
    }
  ];

  const SKIP_PATTERNS = [
    /su pago/i,
    /pago en pesos/i,
    /pago minimo/i,
    /pago m[ií]nimo/i,
    /saldo anterior/i,
    /saldo actual/i,
    /total a pagar/i,
    /total consumos/i,
    /l[ií]mite de compra/i,
    /l[ií]mite de financiaci[oó]n/i,
    /c[oó]digo postal/i,
    /resumen de cuenta/i,
    /vencimiento actual/i,
    /pr[oó]ximo vencimiento/i,
    /bonificacion/i,
    /bonificaci[oó]n/i,
    /credito por/i,
    /cr[eé]dito por/i,
    /\bcuit\b/i,
    /\bcbu\b/i,
    /\bp[aá]gina\s+\d/i,
    /\bhoja\s+\d/i
  ];

  const MONTH_ABBR = {
    ene: '01', jan: '01',
    feb: '02',
    mar: '03',
    abr: '04', apr: '04',
    may: '05',
    jun: '06',
    jul: '07',
    ago: '08', aug: '08',
    sep: '09', set: '09',
    oct: '10',
    nov: '11',
    dic: '12', dec: '12'
  };

  function getCategoryColor(catName, categories) {
    const cats = categories || CATEGORIES;
    const found = cats.find((c) => c.name === catName);
    return found ? found.color : '#94a3b8';
  }

  function normalizeText(str) {
    return (str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function categorizeDescription(desc, merchantRules, categories) {
    const norm = normalizeText(desc);
    if (merchantRules) {
      for (const [key, cat] of Object.entries(merchantRules)) {
        if (key && norm.includes(normalizeText(key))) {
          return cat;
        }
      }
    }
    for (const rule of CATEGORY_KEYWORDS) {
      for (const word of rule.words) {
        if (norm.includes(normalizeText(word))) {
          // Return the matched category only if it exists in the current category set
          const cats = Array.isArray(categories) && categories.length ? categories : CATEGORIES;
          if (cats.some((c) => c.name === rule.cat)) return rule.cat;
          return 'Otros';
        }
      }
    }
    return 'Otros';
  }

  function parseNumberFlexible(raw) {
    if (raw === null || raw === undefined) return NaN;
    let s = String(raw).trim();
    if (!s) return NaN;
    const isNeg = /^-|\(.*\)$/.test(s);
    s = s.replace(/[^\d.,]/g, '');
    if (!s) return NaN;

    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');

    if (lastDot !== -1 && lastComma !== -1) {
      if (lastComma > lastDot) {
        // 12.345,67
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        // 12,345.67
        s = s.replace(/,/g, '');
      }
    } else if (lastComma !== -1) {
      const after = s.slice(lastComma + 1);
      if (after.length === 2 || after.length === 1) {
        s = s.replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else if (lastDot !== -1) {
      const after = s.slice(lastDot + 1);
      if (after.length === 3 && s.split('.').length > 1) {
        s = s.replace(/\./g, '');
      }
    }

    const num = parseFloat(s);
    if (Number.isNaN(num)) return NaN;
    return isNeg ? -num : num;
  }

  function parseDateFlexible(raw, fallbackMonthKey) {
    const s = String(raw || '').trim();
    // YYYY-MM-DD
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) {
      return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    }
    // DD/MM/YYYY or DD.MM.YY or DD-MM-YYYY
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (m) {
      const day = Number(m[1]);
      const mon = Number(m[2]);
      if (day >= 1 && day <= 31 && mon >= 1 && mon <= 12) {
        let yr = m[3];
        if (yr.length === 2) yr = '20' + yr;
        return `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
    // DD-MMM-YY or DD MMM YY or DD-MMM
    m = s.match(/^(\d{1,2})[-\s./]+([a-zA-ZáéíóúÁÉÍÓÚ]{3,4})(?:[-\s./]+(\d{2,4}))?$/i);
    if (m) {
      const monCode = MONTH_ABBR[m[2].toLowerCase().slice(0, 3)];
      const day = Number(m[1]);
      if (monCode && day >= 1 && day <= 31) {
        let yr = m[3] || (fallbackMonthKey ? fallbackMonthKey.slice(0, 4) : String(new Date().getFullYear()));
        if (yr.length === 2) yr = '20' + yr;
        return `${yr}-${monCode}-${String(day).padStart(2, '0')}`;
      }
    }
    // DD/MM or DD.MM without year
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})$/);
    if (m && fallbackMonthKey) {
      const day = Number(m[1]);
      const mon = Number(m[2]);
      if (day >= 1 && day <= 31 && mon >= 1 && mon <= 12) {
        const yr = fallbackMonthKey.slice(0, 4);
        return `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
    return fallbackMonthKey ? `${fallbackMonthKey}-01` : ExpenseStore.getTodayISO();
  }

  function splitCsvLine(line, delimiter) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === delimiter && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function detectDelimiter(lines) {
    const sample = lines.slice(0, 8);
    for (const delim of ['\t', ';', ',']) {
      const counts = sample.map((l) => {
        // Ignore commas used as decimal separators inside numbers like 1.234,56
        const cleaned = delim === ',' ? l.replace(/\d,\d{1,2}(?!\d)/g, '0') : l;
        return splitCsvLine(cleaned, delim).length;
      });
      const multiColLines = counts.filter((c) => c >= 2).length;
      if (multiColLines >= Math.min(2, sample.length) && multiColLines >= Math.ceil(sample.length * 0.5)) {
        return delim;
      }
    }
    return null;
  }

  const DATE_PREFIX_RE =
    /^[*•-]?\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}(?:[-/.]\d{2,4})?|\d{1,2}[-\s./]+(?:ene|jan|feb|mar|abr|apr|may|jun|jul|ago|aug|sep|set|oct|nov|dic|dec)(?:[-\s./]+\d{2,4})?)\s+(.+)$/i;

  function extractLineAmount(bodyText) {
    // Prefer two trailing decimal columns (Pesos + USD) or a single trailing decimal amount
    const dualCol = bodyText.match(/^(.+?)\s+\$?\s*(-?(?:\d{1,3}(?:[.,]\d{3})+|\d+)[.,]\d{2})\s+(?:U\$S|USD|\$)?\s*(-?(?:\d{1,3}(?:[.,]\d{3})+|\d+)[.,]\d{2})\s*$/i);
    if (dualCol) {
      const desc = dualCol[1].trim();
      const firstAmt = parseNumberFlexible(dualCol[2]);
      const secondAmt = parseNumberFlexible(dualCol[3]);
      if (Number.isFinite(firstAmt) && firstAmt > 0) return { desc, amount: firstAmt };
      if (Number.isFinite(secondAmt) && secondAmt > 0) return { desc, amount: secondAmt };
      return null;
    }

    // Single trailing decimal amount (e.g. 45.200,50 or 12900.00)
    const singleDec = bodyText.match(/^(.+?)\s+\$?\s*(-?(?:\d{1,3}(?:[.,]\d{3})+|\d+)[.,]\d{2})\s*$/);
    if (singleDec) {
      const amount = parseNumberFlexible(singleDec[2]);
      if (Number.isFinite(amount) && amount > 0 && amount < 100000000) {
        return { desc: singleDec[1].trim(), amount };
      }
      return null;
    }

    // Integer amount only if preceded by $ or reasonably sized (<= 7 digits, avoiding barcodes/account numbers)
    const intMatch = bodyText.match(/^(.+?)\s+(\$?)\s*(\d{1,7})\s*$/);
    if (intMatch) {
      const amount = Number(intMatch[3]);
      if (Number.isFinite(amount) && amount > 0) {
        return { desc: intMatch[1].trim(), amount };
      }
    }
    return null;
  }

  function cleanMerchantDesc(rawDesc) {
    // Strip leading voucher/comprobante number (e.g. "001234 COMERCIO" -> "COMERCIO") if text follows
    return rawDesc
      .replace(/^\d{4,10}\*?\s+(?=[A-Za-zÁÉÍÓÚÑáéíóúñ])/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseStatementText(rawText, fallbackMonthKey, merchantRules, options) {
    const isPdf = Boolean(options && options.isPdf);
    const categories = (options && options.categories) ? options.categories : null;
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (!lines.length) return [];

    const delimiter = isPdf ? null : detectDelimiter(lines);
    const transactions = [];

    if (delimiter) {
      const rows = lines.map((l) => splitCsvLine(l, delimiter));
      let startIdx = 0;
      let dateCol = -1;
      let descCol = -1;
      let amountCol = -1;
      let catCol = -1;

      const firstNorm = rows[0].map((c) => normalizeText(c));
      const looksLikeHeader = firstNorm.some((c) =>
        ['fecha', 'date', 'comercio', 'descripcion', 'detalle', 'importe', 'monto', 'pesos', 'valor'].some((k) =>
          c.includes(k)
        )
      );

      if (looksLikeHeader) {
        startIdx = 1;
        firstNorm.forEach((col, i) => {
          if (dateCol === -1 && (col.includes('fecha') || col.includes('date'))) dateCol = i;
          if (
            descCol === -1 &&
            (col.includes('desc') || col.includes('comercio') || col.includes('detalle') || col.includes('concepto'))
          ) {
            descCol = i;
          }
          if (
            amountCol === -1 &&
            (col.includes('importe') || col.includes('monto') || col.includes('pesos') || col.includes('valor') || col.includes('amount'))
          ) {
            amountCol = i;
          }
          if (catCol === -1 && col.includes('categ')) catCol = i;
        });
      }

      for (let i = startIdx; i < rows.length; i++) {
        const cols = rows[i];
        if (cols.length < 2) continue;

        let rawDate = dateCol >= 0 ? cols[dateCol] : '';
        let rawDesc = descCol >= 0 ? cols[descCol] : '';
        let rawAmt = amountCol >= 0 ? cols[amountCol] : '';
        let rawCat = catCol >= 0 ? cols[catCol] : '';

        if (!looksLikeHeader) {
          if (cols.length >= 3) {
            rawDate = cols[0];
            rawDesc = cols[1];
            rawAmt = cols[cols.length - 1];
          } else {
            rawDesc = cols[0];
            rawAmt = cols[1];
          }
        }

        if (!rawDesc || SKIP_PATTERNS.some((re) => re.test(rawDesc))) continue;
        const amount = parseNumberFlexible(rawAmt);
        if (!Number.isFinite(amount) || amount <= 0 || amount >= 100000000) continue;

        const date = parseDateFlexible(rawDate, fallbackMonthKey);
        const cleanedDesc = cleanMerchantDesc(rawDesc);
        const category =
          rawCat && CATEGORIES.some((c) => c.name === rawCat)
            ? rawCat
            : categorizeDescription(cleanedDesc, merchantRules, categories);

        transactions.push({
          id: ExpenseStore.uid('tx'),
          date,
          description: cleanedDesc,
          amount: Math.round(amount * 100) / 100,
          category
        });
      }
    }

    // Structured dated line parser for PDF text and pasted statements
    if (!transactions.length) {
      for (const line of lines) {
        if (SKIP_PATTERNS.some((re) => re.test(line))) continue;
        const dm = line.match(DATE_PREFIX_RE);
        if (!dm) continue;

        const rawDate = dm[1];
        const body = dm[2].trim();
        const extracted = extractLineAmount(body);
        if (!extracted) continue;

        const cleanedDesc = cleanMerchantDesc(extracted.desc);
        if (!cleanedDesc || cleanedDesc.length < 2 || SKIP_PATTERNS.some((re) => re.test(cleanedDesc))) continue;
        // Skip lines where description is purely numbers/symbols
        if (!/[a-zA-ZÁÉÍÓÚÑáéíóúñ]/.test(cleanedDesc)) continue;

        transactions.push({
          id: ExpenseStore.uid('tx'),
          date: parseDateFlexible(rawDate, fallbackMonthKey),
          description: cleanedDesc,
          amount: Math.round(extracted.amount * 100) / 100,
          category: categorizeDescription(cleanedDesc, merchantRules)
        });
      }
    }

    return transactions;
  }

  async function extractTextFromPDF(file) {
    if (!global.pdfjsLib) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
        script.onload = resolve;
        script.onerror = () =>
          reject(
            new Error(
              'No se pudo cargar el lector PDF (verificá conexión a internet o pegá el texto del PDF directamente).'
            )
          );
        document.head.appendChild(script);
      });
      if (global.pdfjsLib) {
        global.pdfjsLib.GlobalWorkerOptions.workerSrc =
          'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      }
    }

    const buffer = await file.arrayBuffer();
    const pdf = await global.pdfjsLib.getDocument({ data: buffer }).promise;
    const allLines = [];

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const rowsByY = new Map();

      for (const item of tc.items) {
        const str = (item.str || '').trim();
        if (!str) continue;
        const y = Math.round(item.transform[5] / 2) * 2;
        if (!rowsByY.has(y)) rowsByY.set(y, []);
        rowsByY.get(y).push({ x: item.transform[4], str });
      }

      const sortedY = Array.from(rowsByY.keys()).sort((a, b) => b - a);
      for (const y of sortedY) {
        const chunks = rowsByY.get(y).sort((a, b) => a.x - b.x).map((i) => i.str);
        allLines.push(chunks.join(' '));
      }
    }

    return allLines.join('\n');
  }

  function summarizeByCategory(transactions, categories) {
    const cats = Array.isArray(categories) && categories.length ? categories : CATEGORIES;
    const map = new Map();
    cats.forEach((c) => map.set(c.name, { category: c.name, color: c.color, total: 0, count: 0 }));
    // Ensure 'Otros' exists
    if (!map.has('Otros')) map.set('Otros', { category: 'Otros', color: '#94a3b8', total: 0, count: 0 });

    let grandTotal = 0;
    for (const tx of transactions) {
      const amt = Number(tx.amount || 0);
      grandTotal += amt;
      const cat = map.has(tx.category) ? tx.category : 'Otros';
      const entry = map.get(cat);
      entry.total += amt;
      entry.count += 1;
    }

    const list = Array.from(map.values())
      .filter((x) => x.total > 0)
      .sort((a, b) => b.total - a.total)
      .map((x) => ({
        ...x,
        percent: grandTotal > 0 ? (x.total / grandTotal) * 100 : 0
      }));

    return { grandTotal, list, map };
  }

  function getFilteredCardTransactions(state, monthKey, cardBrand) {
    return state.cardStatements
      .filter((st) => (!monthKey || st.monthKey === monthKey) && (!cardBrand || cardBrand === 'ALL' || st.cardName === cardBrand))
      .flatMap((st) =>
        st.transactions.map((tx) => ({
          ...tx,
          statementId: st.id,
          cardName: st.cardName,
          monthKey: st.monthKey
        }))
      );
  }

  function getAvailableCardMonths(state) {
    const set = new Set(state.cardStatements.map((s) => s.monthKey).filter(Boolean));
    return Array.from(set).sort();
  }

  function generateSampleCSV(monthKey) {
    const m = monthKey || ExpenseStore.getCurrentMonthKey();
    const rows = [
      'Fecha;Descripcion;Importe',
      `03/${m.slice(5, 7)}/${m.slice(0, 4)};COTO SUPERMERCADO;84500.50`,
      `05/${m.slice(5, 7)}/${m.slice(0, 4)};YPF ESTACION CENTRAL;42000.00`,
      `07/${m.slice(5, 7)}/${m.slice(0, 4)};NETFLIX.COM;14900.00`,
      `09/${m.slice(5, 7)}/${m.slice(0, 4)};PEDIDOSYA BURGER;26500.00`,
      `12/${m.slice(5, 7)}/${m.slice(0, 4)};FARMACITY;31200.00`,
      `15/${m.slice(5, 7)}/${m.slice(0, 4)};MERCADOLIBRE COMPRA;67800.00`,
      `18/${m.slice(5, 7)}/${m.slice(0, 4)};CARREFOUR EXPRESS;38900.00`,
      `21/${m.slice(5, 7)}/${m.slice(0, 4)};SPOTIFY PREMIUM;7500.00`,
      `24/${m.slice(5, 7)}/${m.slice(0, 4)};IMP SELLOS Y PERCEPCION;11450.00`
    ];
    return rows.join('\n');
  }

  function buildSampleCardStatements(merchantRules) {
    const cur = ExpenseStore.getCurrentMonthKey();
    const prev1 = ExpenseStore.shiftMonth(cur, -1);
    const prev2 = ExpenseStore.shiftMonth(cur, -2);

    const defs = [
      {
        monthKey: prev2,
        cardName: 'Visa',
        items: [
          ['04', 'COTO SUPERMERCADO', 112000],
          ['07', 'CARREFOUR EXPRESS', 43500],
          ['10', 'YPF NAFTA SUPER', 58000],
          ['12', 'PEDIDOSYA', 28000],
          ['15', 'NETFLIX.COM', 13500],
          ['18', 'FARMACITY', 24000],
          ['22', 'MERCADOLIBRE', 54000],
          ['26', 'IMP SELLOS RG', 9800]
        ]
      },
      {
        monthKey: prev1,
        cardName: 'Visa',
        items: [
          ['03', 'COTO SUPERMERCADO', 124500],
          ['06', 'DIA SUPERMERCADO', 38200],
          ['09', 'SHELL COMBUSTIBLE', 64000],
          ['11', 'RAPPI RESTAURANTE', 34500],
          ['14', 'STARBUCKS COFFEE', 12900],
          ['16', 'NETFLIX.COM', 14900],
          ['17', 'SPOTIFY', 7500],
          ['20', 'FARMACITY', 29800],
          ['23', 'ZARA SHOPPING', 89000],
          ['27', 'IVA SERVICIOS DIG', 11200]
        ]
      },
      {
        monthKey: cur,
        cardName: 'Visa',
        items: [
          ['02', 'COTO SUPERMERCADO', 118900],
          ['05', 'JUMBO HIPERMERCADO', 51400],
          ['08', 'YPF COMBUSTIBLE', 71500],
          ['10', 'UBER VIAJES', 19400],
          ['12', 'PEDIDOSYA PIZZA', 31200],
          ['15', 'NETFLIX.COM', 14900],
          ['15', 'SPOTIFY', 7500],
          ['18', 'FARMACITY', 35600],
          ['21', 'MERCADOLIBRE TECH', 76000],
          ['25', 'IMP SELLOS Y PERCEP', 12600]
        ]
      }
    ];

    return defs.map((d) => ({
      id: ExpenseStore.uid('st'),
      cardName: d.cardName,
      monthKey: d.monthKey,
      fileName: `resumen_${d.cardName.toLowerCase()}_${d.monthKey}.csv`,
      uploadedAt: ExpenseStore.getTodayISO(),
      transactions: d.items.map(([day, desc, amt]) => ({
        id: ExpenseStore.uid('tx'),
        date: `${d.monthKey}-${day}`,
        description: desc,
        amount: amt,
        category: categorizeDescription(desc, merchantRules)
      }))
    }));
  }

  function getCategories(state) {
    // Returns the editable categories from state, falling back to defaults
    if (state && Array.isArray(state.cardCategories) && state.cardCategories.length) {
      return state.cardCategories;
    }
    return CATEGORIES;
  }

  global.CardAnalyzer = {
    CATEGORIES,
    getCategories,
    getCategoryColor,
    categorizeDescription,
    parseStatementText,
    extractTextFromPDF,
    summarizeByCategory,
    getFilteredCardTransactions,
    getAvailableCardMonths,
    generateSampleCSV,
    buildSampleCardStatements
  };
})(window);
