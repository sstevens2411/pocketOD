#!/usr/bin/env node
/*
 * Builds one static SEO page per contact lens manufacturer from the LENSES
 * array in index.html. index.html is the single source of truth: never edit
 * the generated pages by hand, change the lens data and rerun this script.
 *
 *   node scripts/build-manufacturer-pages.js
 *
 * No dependencies. The script only reads the LENSES and WATER_CONTENT array
 * and object literals out of index.html and evaluates each literal on its own
 * in an empty sandbox; the rest of index.html is never executed. Output is
 * deterministic (no timestamps), so rerunning without data changes leaves
 * every file byte-for-byte identical.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'index.html');
const SITE = 'https://pocketod.com';
const SCRIPT_PATH = 'scripts/build-manufacturer-pages.js';

// One entry per manufacturer page. `brand` must match LENSES[].brand exactly.
const MANUFACTURERS = [
    {
        brand: 'CooperVision',
        file: 'cooper-vision-contact-lens-parameters.html',
        name: 'CooperVision',
        fullName: 'CooperVision',
        color: '#0d9488',
    },
    {
        brand: 'Alcon',
        file: 'alcon-contact-lens-parameters.html',
        name: 'Alcon',
        fullName: 'Alcon',
        color: '#2563eb',
    },
    {
        brand: 'J&J Acuvue',
        file: 'acuvue-contact-lens-parameters.html',
        name: 'Acuvue',
        fullName: 'Acuvue (Johnson & Johnson Vision)',
        color: '#7c3aed',
    },
    {
        brand: 'Bausch + Lomb',
        file: 'bausch-lomb-contact-lens-parameters.html',
        name: 'Bausch + Lomb',
        fullName: 'Bausch + Lomb',
        color: '#d97706',
    },
];

const TYPE_SECTIONS = [
    { type: 'sphere', title: 'Spherical Lenses', cols: ['sph'] },
    { type: 'toric', title: 'Toric Lenses (Astigmatism)', cols: ['sph', 'cyl', 'axis'] },
    { type: 'multifocal', title: 'Multifocal Lenses (Presbyopia)', cols: ['sph', 'add'] },
    { type: 'multifocal-toric', title: 'Multifocal Toric Lenses', cols: ['sph', 'cyl', 'axis', 'add'] },
    { type: 'myopia-mgmt', title: 'Myopia Management Lenses', cols: ['sph'] },
];

const TYPE_LABEL = {
    'sphere': 'spherical',
    'toric': 'toric',
    'multifocal': 'multifocal',
    'multifocal-toric': 'multifocal toric',
    'myopia-mgmt': 'myopia management',
};

const MODALITY_LABEL = { daily: 'Daily', weekly: 'Weekly', biweekly: '2-Week', monthly: 'Monthly' };

// ---------------------------------------------------------------------------
// Reading the data out of index.html
// ---------------------------------------------------------------------------

// Returns the source text of the array/object literal assigned by `marker`,
// found by bracket matching that skips strings and comments.
function extractLiteral(html, marker) {
    const at = html.indexOf(marker);
    if (at === -1) throw new Error(`Could not find "${marker}" in index.html`);
    if (html.indexOf(marker, at + 1) !== -1) throw new Error(`"${marker}" appears more than once in index.html`);
    let i = at + marker.length;
    while (/\s/.test(html[i])) i++;
    const start = i;
    if (html[start] !== '[' && html[start] !== '{') throw new Error(`"${marker}" is not followed by [ or {`);
    let depth = 0;
    let quote = null;
    for (; i < html.length; i++) {
        const c = html[i];
        if (quote) {
            if (c === '\\') { i++; continue; }
            if (c === quote) quote = null;
            continue;
        }
        if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
        if (c === '/' && html[i + 1] === '/') { i = html.indexOf('\n', i); continue; }
        if (c === '/' && html[i + 1] === '*') { i = html.indexOf('*/', i) + 1; continue; }
        if (c === '[' || c === '{') depth++;
        else if (c === ']' || c === '}') {
            depth--;
            if (depth === 0) return html.slice(start, i + 1);
        }
    }
    throw new Error(`Unterminated literal after "${marker}"`);
}

// Evaluates a plain data literal with no access to globals, require or the
// rest of the page. Anything that is not pure data throws.
function evalLiteral(src, label) {
    try {
        return vm.runInNewContext('(' + src + ')', Object.create(null), { timeout: 2000 });
    } catch (err) {
        throw new Error(`Could not parse ${label}: ${err.message}`);
    }
}

function loadData() {
    const html = fs.readFileSync(SOURCE, 'utf8');
    const lenses = evalLiteral(extractLiteral(html, 'const LENSES ='), 'LENSES');
    const water = evalLiteral(extractLiteral(html, 'const WATER_CONTENT ='), 'WATER_CONTENT');
    if (!Array.isArray(lenses) || lenses.length === 0) throw new Error('LENSES is empty or not an array');

    const required = ['name', 'brand', 'type', 'modality', 'dk', 'bc', 'diam', 'sphMin', 'sphMax', 'cylMin', 'cylMax', 'addTypes', 'material'];
    const knownBrands = new Set(MANUFACTURERS.map(m => m.brand));
    const knownTypes = new Set(TYPE_SECTIONS.map(s => s.type));
    const problems = [];
    lenses.forEach((l, idx) => {
        const label = l && l.name ? `"${l.name}"` : `#${idx}`;
        required.forEach(f => { if (l[f] === undefined || l[f] === null) problems.push(`${label} is missing ${f}`); });
        if (!knownBrands.has(l.brand)) problems.push(`${label} has brand "${l.brand}", which has no page in MANUFACTURERS`);
        if (!knownTypes.has(l.type)) problems.push(`${label} has type "${l.type}", which has no section in TYPE_SECTIONS`);
        if (!MODALITY_LABEL[l.modality]) problems.push(`${label} has unknown modality "${l.modality}"`);
    });
    if (problems.length) throw new Error('Lens data problems:\n  ' + problems.join('\n  '));
    return { lenses, water };
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function esc(s) {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// Dioptric power with an explicit sign and a true minus sign.
function pwr(n) {
    if (Math.abs(n) < 0.001) return 'Plano';
    return (n > 0 ? '+' : '−') + Math.abs(n).toFixed(2);
}

function sphStepNote(l) {
    const neg = l.sph50start || 6;
    const pos = l.sph50startPlus !== undefined ? l.sph50startPlus : neg;
    const maxAbs = Math.max(Math.abs(l.sphMin), Math.abs(l.sphMax));
    if (maxAbs <= Math.min(neg, pos)) return '0.25 D steps';
    if (neg !== pos) return `0.25 D steps; 0.50 D beyond −${neg.toFixed(2)} / +${pos.toFixed(2)}`;
    return `0.25 D steps; 0.50 D beyond ±${neg.toFixed(2)}`;
}

function sphCell(l) {
    const plano = l.hasPlano ? ', incl. plano' : '';
    return `<span class="nw">${pwr(l.sphMin)} to ${pwr(l.sphMax)}</span><small>${sphStepNote(l)}${plano}</small>`;
}

function cylCell(l) {
    return `<span class="nw">${pwr(l.cylMin)} to ${pwr(l.cylMax)}</span><small>0.50 D steps</small>`;
}

function axisCell(l) {
    if (!l.axes) return '—';
    const m = l.axes.match(/^(.+°)\s*\((.+)\)$/);
    const main = m ? m[1] : l.axes;
    const sub = [];
    if (m) sub.push(m[2].replace(/\bfull\b/, 'steps'));
    if (l.axisRestrictions) sub.push('limited at some powers†');
    return `${esc(main)}${sub.length ? `<small>${esc(sub.join('; ')).replace('†', '&dagger;')}</small>` : ''}`;
}

function addCell(l) {
    return l.addTypes && l.addTypes.length ? esc(l.addTypes.join(', ')) : '—';
}

function bcCell(l) {
    return esc(l.bc.split('/').map(s => s.trim()).join(' / '));
}

function wearLabel(l) {
    if (l.wear === 'EW 30-night') return 'up to 30-night extended wear';
    if (l.wear === 'EW') return 'extended wear approved';
    return null;
}

function lensMeta(l, water) {
    const parts = [esc(l.material.replace(/\s*\(([^)]+)\)$/, ' · $1'))];
    parts.push(`Dk/t ${esc(l.dk)}`);
    if (water[l.material] !== undefined) parts.push(`${esc(water[l.material])}% H₂O`);
    const wear = wearLabel(l);
    if (wear) parts.push(wear);
    return parts.join(' · ');
}

function lensNameCell(l, water) {
    let html = `<strong>${esc(l.name)}</strong><small>${lensMeta(l, water)}</small>`;
    if (l.stabilization) html += `<small>Stabilization: ${esc(l.stabilization)}</small>`;
    if (l.note) html += `<small>${esc(l.note)}</small>`;
    if (l.discontinuing && !l.discontinued) html += `<small class="warn">${esc(l.discontinuing)}</small>`;
    if (l.infoBanner) html += `<small class="warn">${esc(l.infoBanner)}</small>`;
    return html;
}

const COL_HEAD = { sph: 'Sphere', cyl: 'Cylinder', axis: 'Axis', add: 'ADD' };
const COL_CELL = { sph: sphCell, cyl: cylCell, axis: axisCell, add: addCell };

function plural(n, one, many) {
    return `${n} ${n === 1 ? one : (many || one + 's')}`;
}

function listJoin(items) {
    if (items.length <= 1) return items.join('');
    if (items.length === 2) return items.join(' and ');
    return items.slice(0, -1).join(', ') + ', and ' + items[items.length - 1];
}

// ---------------------------------------------------------------------------
// Page sections
// ---------------------------------------------------------------------------

function typeSection(section, lenses, water) {
    const head = ['Lens', 'Replacement', 'BC', 'DIA', ...section.cols.map(c => COL_HEAD[c])];
    const rows = lenses.map(l => {
        const cells = [
            lensNameCell(l, water),
            esc(MODALITY_LABEL[l.modality]),
            bcCell(l),
            esc(l.diam),
            ...section.cols.map(c => COL_CELL[c](l)),
        ];
        return `        <tr>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
    });
    const restricted = lenses.filter(l => l.axisRestrictions && l.axisRestrictions.length);
    const restrictHtml = restricted.length ? '\n' + restricted.map(axisRestrictionBlock).join('\n') : '';
    const footnote = restricted.length
        ? `\n        <p class="footnote">&dagger; Not every axis is made at every power. Expand the lens below for its axis limits.</p>`
        : '';
    return `    <section class="mfr-section" id="${section.type}">
        <div class="mfr-header">
            <h2>${esc(section.title)}</h2>
        </div>
        <div class="mfr-body">
        <div class="table-wrap">
        <table class="param-table">
        <thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead>
        <tbody>
${rows.join('\n')}
        </tbody>
        </table>
        </div>${footnote}${restrictHtml}
        </div>
        <a class="cta-btn" href="${SITE}/#contactlensdatabase">Compare ${esc(TYPE_LABEL[section.type])} lenses in Pocket OD &rarr;</a>
    </section>`;
}

function axisRestrictionBlock(l) {
    const rows = l.axisRestrictions.map(r => {
        const cyls = r.cyls.map(pwr).join(', ');
        let sph = 'all sphere powers';
        if (r.sphRange) sph = `sphere ${pwr(r.sphRange[0])} to ${pwr(r.sphRange[1])}`;
        else if (r.sphMax !== undefined) sph = `sphere up to ${pwr(r.sphMax)}`;
        if (r.sph50all) sph += ' (0.50 D steps)';
        const axes = r.axes.length === 0 ? '<strong>Not available</strong>' : r.axes.map(a => a + '°').join(', ');
        return `            <tr><td>Cyl ${cyls}<small>${sph}</small></td><td>${axes}</td></tr>`;
    });
    return `        <details class="restrict">
            <summary>${esc(l.name)}: axis limits</summary>
            <div class="table-wrap">
            <table class="param-table narrow">
            <thead><tr><th>Power</th><th>Axes made</th></tr></thead>
            <tbody>
${rows.join('\n')}
            </tbody>
            </table>
            </div>
        </details>`;
}

function discontinuedSection(lenses) {
    const rows = lenses.map(l => {
        const status = l.discontinuing ? esc(l.discontinuing) : 'Discontinued';
        return `        <tr><td><strong>${esc(l.name)}</strong></td><td>${esc(TYPE_LABEL[l.type])}</td><td>${esc(MODALITY_LABEL[l.modality])}</td><td>${status}</td></tr>`;
    });
    return `    <section class="mfr-section muted" id="discontinued">
        <div class="mfr-header">
            <h2>Discontinued Lenses</h2>
        </div>
        <div class="mfr-body">
        <p>Listed for reference when renewing an older Rx. Pocket OD leaves these out of its fitting suggestions.</p>
        <div class="table-wrap">
        <table class="param-table">
        <thead><tr><th>Lens</th><th>Type</th><th>Replacement</th><th>Status</th></tr></thead>
        <tbody>
${rows.join('\n')}
        </tbody>
        </table>
        </div>
        </div>
    </section>`;
}

function privateLabelSection(lenses) {
    const rows = [];
    lenses.forEach(l => (l.privateLabels || []).forEach(pl => rows.push({ label: pl.name, retailer: pl.retailer, lens: l.name })));
    if (!rows.length) return '';
    return `    <section class="mfr-section" id="private-labels">
        <div class="mfr-header">
            <h2>Private-Label Equivalents</h2>
        </div>
        <div class="mfr-body">
        <p>Store brands made to the same parameters as the lens they are based on.</p>
        <details class="restrict">
            <summary>Show ${plural(rows.length, 'private label')}</summary>
            <div class="table-wrap">
            <table class="param-table">
            <thead><tr><th>Private label</th><th>Sold by</th><th>Same lens as</th></tr></thead>
            <tbody>
${rows.map(r => `            <tr><td><strong>${esc(r.label)}</strong></td><td>${esc(r.retailer)}</td><td>${esc(r.lens)}</td></tr>`).join('\n')}
            </tbody>
            </table>
            </div>
        </details>
        </div>
    </section>`;
}

function keyPoints(mfr, current, discontinued) {
    const points = [];

    const byType = TYPE_SECTIONS
        .map(s => ({ s, n: current.filter(l => l.type === s.type).length }))
        .filter(x => x.n)
        .map(x => `<a href="#${x.s.type}">${x.n} ${esc(TYPE_LABEL[x.s.type])}</a>`);
    points.push(`${plural(current.length, 'current lens', 'current lenses')}: ${listJoin(byType)}`);

    const lo = current.reduce((a, b) => (b.sphMin < a.sphMin ? b : a));
    const hi = current.reduce((a, b) => (b.sphMax > a.sphMax ? b : a));
    points.push(`Sphere powers from ${pwr(lo.sphMin)} D (${esc(lo.name)}) to ${pwr(hi.sphMax)} D (${esc(hi.name)})`);

    const torics = current.filter(l => l.cylMin !== 0 || l.cylMax !== 0);
    if (torics.length) {
        const maxCyl = torics.reduce((a, b) => (Math.abs(b.cylMax) > Math.abs(a.cylMax) ? b : a));
        const limited = torics.filter(l => l.axisRestrictions).length;
        let s = `Cylinder up to ${pwr(maxCyl.cylMax)} D (${esc(maxCyl.name)})`;
        if (limited) s += `; ${plural(limited, 'toric has', 'torics have')} axis limits at some powers`;
        points.push(s);
    }

    const bcs = [...new Set(current.flatMap(l => l.bc.split('/').map(s => s.trim())))].sort();
    const dias = [...new Set(current.map(l => l.diam))].sort();
    points.push(`Base curves ${bcs.join(', ')} mm; diameters ${dias.join(', ')} mm`);

    if (discontinued.length) {
        points.push(`<a href="#discontinued">${plural(discontinued.length, 'discontinued lens', 'discontinued lenses')}</a> listed separately`);
    }
    points.push(`Also see: <a href="contact-lens-parameters.html">all manufacturers</a> &middot; <a href="toric-contact-lens-fitting.html">Toric Contact Lens Fitting Guide</a>`);

    return `    <div class="key-points">
        <div class="key-points-title">Key Points</div>
        <ul>
${points.map(p => `            <li>${p}</li>`).join('\n')}
        </ul>
    </div>`;
}

function otherManufacturers(mfr) {
    const links = MANUFACTURERS
        .filter(m => m.brand !== mfr.brand)
        .map(m => `<a href="${m.file}" style="color:var(--accent);">${esc(m.name)}</a>`);
    return `    <p style="font-size:14px; color:var(--ink-muted); margin-bottom:0; text-align:center;">
        More parameters: ${links.join(' &middot; ')} &middot; <a href="contact-lens-parameters.html" style="color:var(--accent);">All manufacturers &rarr;</a>
    </p>`;
}

// ---------------------------------------------------------------------------
// Title and description
// ---------------------------------------------------------------------------

function pageTitle(mfr) {
    const candidates = [
        `${mfr.name} Contact Lens Parameters (Sphere, Cylinder, Axis, Base Curve) | Pocket OD`,
        `${mfr.name} Contact Lens Parameters (Sph, Cyl, Axis, BC) | Pocket OD`,
        `${mfr.name} Contact Lens Parameters (Sph/Cyl/Axis/BC) | Pocket OD`,
        `${mfr.name} Contact Lens Parameters | Pocket OD`,
    ];
    return candidates.find(t => t.length <= 60) || candidates[candidates.length - 1];
}

function pageDescription(mfr, current) {
    const n = current.length;
    const candidates = [
        `All ${n} current ${mfr.name} soft contact lenses: sphere, cylinder and axis ranges, base curve, diameter, ADD, Dk/t and water content. Free for ODs.`,
        `All ${n} current ${mfr.name} soft contact lenses: sphere, cylinder, axis, base curve, diameter, ADD and Dk/t. Free for ODs.`,
        `${n} current ${mfr.name} contact lenses: sphere, cylinder, axis, base curve and diameter, in one table.`,
    ];
    const pick = candidates.find(d => d.length < 155);
    if (!pick) throw new Error(`No meta description under 155 characters for ${mfr.name}`);
    return pick;
}

// ---------------------------------------------------------------------------
// Whole page
// ---------------------------------------------------------------------------

function buildPage(mfr, all, water) {
    const lenses = all.filter(l => l.brand === mfr.brand);
    const current = lenses.filter(l => !l.discontinued);
    const discontinued = lenses.filter(l => l.discontinued);
    if (!current.length) throw new Error(`No current lenses for ${mfr.brand}`);

    const url = `${SITE}/${mfr.file}`;
    const title = pageTitle(mfr);
    const description = pageDescription(mfr, current);
    const h1 = `${mfr.fullName} Contact Lens Parameters`;
    const intro = `Sphere, cylinder, axis, base curve, diameter and ADD options for all ${current.length} current ${mfr.name} soft lenses, taken from the Pocket OD lens database.`;

    const sections = TYPE_SECTIONS
        .map(s => ({ s, ls: current.filter(l => l.type === s.type) }))
        .filter(x => x.ls.length)
        .map(x => typeSection(x.s, x.ls, water));
    if (discontinued.length) sections.push(discontinuedSection(discontinued));
    const pl = privateLabelSection(current);
    if (pl) sections.push(pl);

    const jsonLd = {
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'WebPage',
                '@id': url,
                url,
                name: title,
                description,
                isPartOf: { '@id': SITE },
                inLanguage: 'en-US',
            },
            {
                '@type': 'BreadcrumbList',
                itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Pocket OD', item: SITE },
                    { '@type': 'ListItem', position: 2, name: 'Contact Lens Parameters', item: `${SITE}/contact-lens-parameters.html` },
                    { '@type': 'ListItem', position: 3, name: `${mfr.name} Contact Lens Parameters`, item: url },
                ],
            },
        ],
    };
    const jsonLdText = JSON.stringify(jsonLd, null, 2)
        .replace(/</g, '\\u003c')
        .split('\n').map(line => '    ' + line).join('\n');

    return `<!-- © 2026 Pocket OD. All rights reserved. -->
<!-- GENERATED FILE: do not edit by hand. Built from the LENSES data in index.html.
     To rebuild after any lens data change, run: node ${SCRIPT_PATH} -->
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}">
    <meta name="robots" content="index, follow">
    <meta name="author" content="Pocket OD">
    <meta name="theme-color" content="#1a2332">
    <link rel="canonical" href="${url}">
    <meta property="og:type" content="website">
    <meta property="og:url" content="${url}">
    <meta property="og:title" content="${esc(title)}">
    <meta property="og:description" content="${esc(description)}">
    <meta property="og:image" content="${SITE}/og-logo.png">
    <meta property="og:site_name" content="Pocket OD">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${esc(title)}">
    <meta name="twitter:description" content="${esc(description)}">
    <meta name="twitter:image" content="${SITE}/og-logo.png">
    <link rel="icon" type="image/svg+xml" href="favicon.svg">
    <link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
    <link rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon.png">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Michroma&display=block" rel="stylesheet">
    <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
    <script type="application/ld+json">
${jsonLdText}
    </script>
    <style>
${STYLE.replace('__BRAND__', mfr.color)}
    </style>
</head>
<body>

<header class="header">
    <div class="header-inner">
        <a href="${SITE}" class="logo-group">
            <svg class="logo-eye-svg" width="44" height="44" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M25 55 L25 90 Q25 100 35 100 L85 100 Q95 100 95 90 L95 55" stroke="#0d9488" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
                <g class="logo-eye-blink" style="transform-origin:60px 55px">
                    <path d="M33 55 Q60 28 87 55 Q60 82 33 55Z" stroke="#0d9488" stroke-width="5" fill="rgba(13,148,136,0.1)" stroke-linejoin="round"/>
                    <circle cx="60" cy="55" r="9" fill="#0d9488"/>
                    <circle cx="63.5" cy="52.5" r="2.8" fill="#1a2332"/>
                </g>
            </svg>
            <span class="logo-text">Pocket OD</span>
        </a>
    </div>
</header>

<main class="page">

    <nav class="breadcrumb" aria-label="Breadcrumb">
        <a href="${SITE}">Pocket OD</a> &rsaquo; <a href="contact-lens-parameters.html">Contact Lens Parameters</a> &rsaquo; ${esc(mfr.name)}
    </nav>

    <h1>${esc(h1)}</h1>
    <p class="intro">${esc(intro)}</p>

    <div class="hero-cta">
        <p class="hero-cta-label">Have a spectacle Rx? Get vertexed ${esc(mfr.name)} order parameters in seconds.</p>
        <a class="hero-cta-btn" href="${SITE}/#contactlenscalculator">Open the Contact Lens Calculator &rarr;</a>
    </div>

${keyPoints(mfr, current, discontinued)}

${sections.join('\n\n')}

    <p class="source-note">Parameters as listed in the Pocket OD lens database. Confirm availability with the manufacturer's current fitting guide before ordering.</p>

${otherManufacturers(mfr)}

    <!-- BOTTOM CTA -->
    <div class="bottom-cta">
        <h2>Fit a ${esc(mfr.name)} lens from a spectacle Rx</h2>
        <p>Pocket OD includes automatic vertex conversion, toric and multifocal fitting workflows, step-by-step troubleshooting guides, and complete parameter tables for ${all.filter(l => !l.discontinued).length} lenses — all free, no login required.</p>
        <a class="cta-btn" href="${SITE}/#contactlenscalculator">Open the Contact Lens Calculator &rarr;</a>
    </div>

</main>

<footer>
    <div>&copy; 2026 Pocket OD</div>
    <div style="margin-top:4px;"><a href="https://tally.so/r/44jb1Y" target="_blank" rel="noopener noreferrer">Send Feedback</a> &middot; <a href="mailto:contact@pocketod.com">contact@pocketod.com</a></div>
</footer>

</body>
</html>
`;
}

// Same design tokens and components as contact-lens-parameters.html, plus a
// few additions for multi-line cells, warnings and collapsible axis tables.
const STYLE = `        :root {
            --bg: #ede6de;
            --surface: rgba(0,0,0,0.03);
            --surface-solid: #ffffff;
            --ink: #1a2332;
            --ink-secondary: #475569;
            --ink-muted: #64748b;
            --border: rgba(0,0,0,0.12);
            --accent: #0d9488;
            --accent-light: rgba(13,148,136,0.10);
            --brand: __BRAND__;
            --danger: #dc2626;
            --radius: 10px;
            --radius-lg: 14px;
            --shadow-sm: 0 1px 3px rgba(0,0,0,0.06);
            --shadow-md: 0 2px 8px rgba(0,0,0,0.07);
            --shadow-lg: 0 4px 20px rgba(0,0,0,0.09);
            --mono: 'IBM Plex Mono', 'SF Mono', monospace;
            --sans: 'Plus Jakarta Sans', -apple-system, sans-serif;
        }

        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

        html, body { color-scheme: light; }

        body {
            font-family: var(--sans);
            background: var(--bg);
            color: var(--ink);
            min-height: 100vh;
            -webkit-font-smoothing: antialiased;
        }

        ::selection { background: var(--accent); color: #fff; }

        /* HEADER */
        .header {
            background: #1a2332;
            border-bottom: 1px solid rgba(0,0,0,0.08);
        }
        .header-inner {
            max-width: 860px;
            margin: 0 auto;
            padding: 0 24px;
            display: flex;
            align-items: center;
            height: 56px;
        }
        .logo-group {
            display: flex;
            align-items: center;
            gap: 12px;
            text-decoration: none;
            flex-shrink: 0;
        }
        @keyframes blink {
            0%, 30% { transform: scaleY(1); }
            40% { transform: scaleY(0.05); }
            50% { transform: scaleY(1); }
            70% { transform: scaleY(0.05); }
            80%, 100% { transform: scaleY(1); }
        }
        .logo-group:hover .logo-eye-blink {
            animation: blink 0.6s ease-in-out;
        }
        .logo-text {
            color: #fff;
            font-family: 'Michroma', sans-serif;
            font-size: 22px;
            letter-spacing: 0.02em;
            text-transform: uppercase;
            text-shadow: 0 0 12px rgba(13,148,136,0.5), 0 0 24px rgba(13,148,136,0.25);
        }

        /* MAIN CONTENT */
        .page {
            max-width: 860px;
            margin: 0 auto;
            padding: 48px 24px 72px;
        }

        .breadcrumb {
            font-size: 12px;
            color: var(--ink-muted);
            margin-bottom: 24px;
        }
        .breadcrumb a {
            color: var(--accent);
            text-decoration: none;
        }
        .breadcrumb a:hover { text-decoration: underline; }

        h1 {
            font-size: clamp(24px, 4vw, 34px);
            font-weight: 700;
            color: var(--ink);
            line-height: 1.2;
            margin-bottom: 16px;
        }

        .intro {
            font-size: 17px;
            line-height: 1.7;
            color: var(--ink);
            max-width: 680px;
            margin-bottom: 52px;
        }

        /* SECTIONS */
        .mfr-section {
            background: var(--surface-solid);
            border: 1px solid var(--border);
            border-left-width: 3px;
            border-left-color: var(--brand);
            border-radius: var(--radius-lg);
            padding: 28px 32px 24px;
            margin-bottom: 24px;
            box-shadow: var(--shadow-md);
            scroll-margin-top: 16px;
        }
        .mfr-section.muted { border-left-color: var(--ink-muted); }

        .mfr-header {
            display: flex;
            align-items: center;
            margin-bottom: 14px;
        }

        h2 {
            font-size: 18px;
            font-weight: 700;
            color: var(--brand);
        }
        .mfr-section.muted h2 { color: var(--ink-secondary); }

        .mfr-body {
            font-size: 15px;
            line-height: 1.75;
            color: var(--ink-secondary);
            margin-bottom: 20px;
        }
        .mfr-body > p { margin-bottom: 12px; }

        .mfr-body strong {
            color: var(--ink);
            font-weight: 600;
        }

        .cta-btn {
            display: inline-block;
            padding: 13px 24px;
            background: var(--accent);
            color: #fff;
            font-family: var(--sans);
            font-size: 14px;
            font-weight: 700;
            border-radius: var(--radius);
            text-decoration: none;
            text-align: center;
            box-shadow: 0 2px 8px rgba(13,148,136,0.25);
            transition: transform 0.18s ease, box-shadow 0.18s ease, background 0.18s ease;
        }
        .cta-btn:hover {
            background: #0b8077;
            transform: translateY(-2px);
            box-shadow: 0 6px 20px rgba(13,148,136,0.38);
        }
        .cta-btn:active {
            transform: translateY(0);
            box-shadow: 0 2px 8px rgba(13,148,136,0.25);
        }

        /* BOTTOM CTA */
        .bottom-cta {
            margin-top: 52px;
            background: #1a2332;
            border-radius: var(--radius-lg);
            border-top: 3px solid var(--accent);
            padding: 36px 32px;
            color: #fff;
        }
        .bottom-cta h2 {
            font-size: 20px;
            font-weight: 700;
            color: #fff;
            margin-bottom: 12px;
        }
        .bottom-cta p {
            font-size: 15px;
            line-height: 1.7;
            color: rgba(255,255,255,0.72);
            max-width: 600px;
            margin-bottom: 24px;
        }
        .bottom-cta .cta-btn {
            background: var(--accent);
            color: #fff;
        }

        /* FOOTER */
        footer {
            text-align: center;
            padding: 32px 16px 24px;
            font-size: 12px;
            color: var(--ink-muted);
        }
        footer a {
            color: var(--ink-muted);
            text-decoration: underline;
        }

        /* HERO CTA */
        .hero-cta {
            margin-bottom: 48px;
        }
        .hero-cta-label {
            font-size: 13px;
            color: var(--ink-muted);
            margin-bottom: 10px;
        }
        .hero-cta-btn {
            display: inline-block;
            padding: 14px 28px;
            background: var(--accent);
            color: #fff;
            font-family: var(--sans);
            font-size: 15px;
            font-weight: 700;
            border-radius: var(--radius);
            text-decoration: none;
            transition: opacity 0.15s;
        }
        .hero-cta-btn:hover { opacity: 0.88; }

        @media (max-width: 600px) {
            .mfr-section { padding: 22px 20px 20px; }
            .bottom-cta { padding: 28px 20px; }
            .mfr-section .cta-btn { display: block; }
            .hero-cta-btn { display: block; text-align: center; }
        }

        /* KEY POINTS BOX */
        .key-points {
            background: var(--accent-light);
            border: 1px solid rgba(13,148,136,0.25);
            border-left: 3px solid var(--accent);
            border-radius: var(--radius);
            padding: 18px 22px;
            margin-bottom: 36px;
        }
        .key-points-title {
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            color: var(--accent);
            margin-bottom: 10px;
        }
        .key-points ul {
            margin: 0;
            padding-left: 18px;
            color: var(--ink);
            font-size: 14px;
            line-height: 1.65;
        }
        .key-points ul li + li { margin-top: 5px; }
        .key-points a { color: var(--accent); text-decoration: none; }
        .key-points a:hover { text-decoration: underline; }

        /* PARAMETER TABLE */
        .table-wrap { overflow-x: auto; margin-bottom: 20px; -webkit-overflow-scrolling: touch; }
        .param-table {
            width: 100%;
            border-collapse: collapse;
            font-size: 13px;
            min-width: 520px;
        }
        .param-table.narrow { min-width: 0; }
        .param-table th {
            background: var(--surface);
            color: var(--ink-muted);
            font-size: 10.5px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.05em;
            padding: 7px 10px;
            text-align: left;
            border-bottom: 1px solid var(--border);
            white-space: nowrap;
        }
        .param-table td {
            padding: 7px 10px;
            color: var(--ink-secondary);
            border-bottom: 1px solid var(--border);
            vertical-align: top;
            line-height: 1.5;
        }
        .param-table tr:last-child td { border-bottom: none; }
        .param-table td strong { color: var(--ink); font-weight: 600; }
        .param-table td small { font-size: 11.5px; color: var(--ink-muted); display: block; margin-top: 1px; }
        .param-table td small.warn { color: var(--danger); }
        .param-table .nw { white-space: nowrap; }
        .param-table td:first-child { min-width: 190px; }
        .param-table.narrow td:first-child { min-width: 130px; }
        .footnote { font-size: 11.5px; color: var(--ink-muted); margin: -12px 0 12px; font-style: italic; }

        /* COLLAPSIBLE AXIS LIMITS / PRIVATE LABELS */
        details.restrict {
            border: 1px solid var(--border);
            border-radius: var(--radius);
            background: var(--surface);
            margin-bottom: 8px;
        }
        details.restrict summary {
            cursor: pointer;
            padding: 8px 12px;
            font-size: 13px;
            font-weight: 600;
            color: var(--ink);
        }
        details.restrict .table-wrap { margin: 0 12px 10px; }

        .source-note {
            font-size: 12px;
            color: var(--ink-muted);
            font-style: italic;
            text-align: center;
            margin: 8px 0 20px;
        }`;

// ---------------------------------------------------------------------------

function main() {
    const { lenses, water } = loadData();
    let changed = 0;
    for (const mfr of MANUFACTURERS) {
        const html = buildPage(mfr, lenses, water);
        const out = path.join(ROOT, mfr.file);
        const before = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : null;
        const count = lenses.filter(l => l.brand === mfr.brand).length;
        if (before === html) {
            console.log(`unchanged  ${mfr.file}  (${count} lenses)`);
        } else {
            fs.writeFileSync(out, html);
            changed++;
            console.log(`${before === null ? 'created  ' : 'updated  '}  ${mfr.file}  (${count} lenses)`);
        }
    }
    console.log(changed ? `${changed} file(s) written.` : 'All pages already up to date.');
}

main();
