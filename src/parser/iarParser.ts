import type { DataSource, MapModule, MapParseResult, MapSymbol, MapTotals } from './types';
import { createInferredRegions } from './inferredRegions';

type Sizes = Pick<MapTotals, 'code' | 'roData' | 'rwData'>;

// IAR 7 uses spaces for decimal groups, IAR 9 uses apostrophes for decimal and hex groups.
function parseIARNumber(value: string): number {
  return Number(value.replace(/['\s]/g, ''));
}

function parseModule(line: string, columns: number[] | null): MapModule | null {
  const row = line.trim().match(/^(.+?)\s+(\d[\d' \t]*)$/);
  if (!row) return null;
  const [, name, values] = row;

  if (columns) {
    // ILINK aligns the numeric columns to the right and leaves zero values blank.
    const [codeStart, roStart, rwStart] = columns;
    const cells = [line.slice(codeStart, roStart), line.slice(roStart, rwStart), line.slice(rwStart)]
      .map(cell => cell.trim());
    if (line.slice(0, codeStart).trim() === name && cells.every(cell => !cell || /^\d+(?:[ ']\d{3})*$/.test(cell))) {
      const [code, ro_data, rw_data] = cells.map(parseIARNumber);
      return { name, code, ro_data, rw_data, zi_data: 0 };
    }
  }

  // Accept compact rows only if all three numbers are present.
  const match = values.match(/^(\d+(?:[ ']\d{3})*)\s+(\d+(?:[ ']\d{3})*)\s+(\d+(?:[ ']\d{3})*)$/);
  if (!match) return null;
  const [code, second, third] = match.slice(1).map(parseIARNumber);
  // The older Code/Data/Const layout puts the writable column before the read-only column.
  return { name, code, ro_data: columns ? second : third, rw_data: columns ? third : second, zi_data: 0 };
}

function parseEntry(line: string): MapSymbol | null {
  const match = line.match(/^(.+?)\s+(0x[\da-f']+)(?:\s+(0x[\da-f']+|\d+(?:[ ']\d{3})*))?(?:\s+(\S+)\s+(\S+))?(?:\s.*)?$/i);
  if (!match) return null;
  const [, name, address, size, kind, visibility] = match;
  if (name.startsWith('__')) return null;

  let type = '数据';
  if (/^Code$/i.test(kind)) type = '函数';
  if (/^Data$/i.test(kind)) type = '变量';
  if (/^Const$/i.test(kind)) type = '常量';

  return {
    name,
    address: parseIARNumber(address),
    size: size ? parseIARNumber(size) : 0,
    section: '',
    type,
    scope: /^(Lc|Local|St|Static)$/i.test(visibility) ? 'Local' : 'Global'
  };
}

function source(kind: DataSource['kind'], detail: string): DataSource {
  return { kind, label: kind[0].toUpperCase() + kind.slice(1), detail };
}

function buildResult(
  symbols: MapSymbol[], modules: MapModule[], grandTotal: Sizes | undefined, summary: Partial<Sizes>
): MapParseResult {
  const unavailable = source('unavailable', 'No corresponding IAR MAP data was found.');
  const inferred = source('inferred', 'Region and capacity inferred from usage, not the device limits.');
  const sizeSource = (key: keyof Sizes) => {
    if (summary[key] !== undefined) return source('official', 'Parsed from the IAR memory summary.');
    if (grandTotal) return source('official', 'Parsed from Grand Total in MODULE SUMMARY.');
    if (modules.length) return source('computed', 'Summed from MODULE SUMMARY rows.');
    return unavailable;
  };

  // Fall back per field so a partial footer cannot erase another reported value.
  const sizes: Partial<Sizes> = {};
  if (modules.length && !grandTotal) {
    sizes.code = modules.reduce((sum, row) => sum + row.code, 0);
    sizes.roData = modules.reduce((sum, row) => sum + row.ro_data, 0);
    sizes.rwData = modules.reduce((sum, row) => sum + row.rw_data, 0);
  }
  const { code, roData, rwData } = { ...sizes, ...grandTotal, ...summary };

  // ILINK includes the RW initialization image in read-only memory and counts ZI in RW.
  const flashUsed = code !== undefined && roData !== undefined ? code + roData : undefined;
  const ramUsed = rwData;
  const memoryRegions = createInferredRegions(flashUsed, ramUsed);
  return {
    formatType: 'IAR',
    symbols,
    modules,
    sections: [],
    memoryRegions,
    totals: {
      code: code ?? 0,
      roData: roData ?? 0,
      rwData: rwData ?? 0,
      ziData: 0,
      flashUsed: flashUsed ?? 0,
      ramUsed: ramUsed ?? 0,
      flashTotal: memoryRegions.find(region => region.name === 'FLASH')?.length ?? 0,
      ramTotal: memoryRegions.find(region => region.name === 'RAM')?.length ?? 0
    },
    sources: {
      formatType: source('official', 'Detected IAR linker MAP format.'),
      symbols: symbols.length ? source('official', 'Parsed from ENTRY LIST.') : unavailable,
      modules: modules.length ? source('official', 'Parsed from MODULE SUMMARY.') : unavailable,
      sections: unavailable,
      memoryRegions: memoryRegions.length ? inferred : unavailable,
      totals: {
        code: sizeSource('code'),
        roData: sizeSource('roData'),
        rwData: sizeSource('rwData'),
        ziData: source('unavailable', 'IAR includes zero-initialized data in readwrite data.'),
        flashUsed: flashUsed === undefined ? unavailable : source('computed', 'Read-only code plus read-only data.'),
        ramUsed: ramUsed === undefined ? unavailable : source('computed', 'Readwrite data, including zero-initialized data.'),
        flashTotal: flashUsed === undefined ? unavailable : inferred,
        ramTotal: ramUsed === undefined ? unavailable : inferred
      }
    }
  };
}

export function parseIAR(content: string): MapParseResult {
  const symbols: MapSymbol[] = [];
  const modules: MapModule[] = [];
  const summary: Partial<Sizes> = {};
  let section = '';
  let columns: number[] | null | undefined;
  let grandTotal: Sizes | undefined;
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const text = line.trim();
    if (!text || /^[*=-]+$/.test(text)) continue;
    if (text.startsWith('***')) {
      section = text.replace(/^\*+|\*+$/g, '').trim().toUpperCase();
      continue;
    }

    const memory = text.match(/^([\d' ]+)\s+bytes? of (readonly|readwrite)\s+(code|data) memory\b/i);
    if (memory) {
      const [, value, access, kind] = memory;
      if (/^readonly$/i.test(access)) {
        summary[/^code$/i.test(kind) ? 'code' : 'roData'] = parseIARNumber(value);
      } else if (/^data$/i.test(kind)) {
        summary.rwData = parseIARNumber(value);
      }
      continue;
    }

    if (section === 'MODULE SUMMARY') {
      if (/^Module\s+/i.test(text)) {
        const header = line.toLowerCase();
        columns = ['ro code', 'ro data', 'rw data'].map(label => header.indexOf(label));
        if (columns.includes(-1)) columns = /^Module\s+Code\s+Data\s+Const$/i.test(text) ? null : undefined;
        continue;
      }
      if (columns === undefined || /^Total:/i.test(text)) continue;
      const row = parseModule(line, columns);
      if (!row) continue;
      if (/^Grand Total:$/i.test(row.name)) {
        grandTotal = { code: row.code, roData: row.ro_data, rwData: row.rw_data };
      } else {
        modules.push(row);
      }
    } else if (section === 'ENTRY LIST') {
      // ILINK wraps long names onto their own line above the address.
      const entry = /^0x/i.test(text) ? lines[i - 1].trim() + ' ' + text : text;
      const symbol = parseEntry(entry);
      if (symbol) symbols.push(symbol);
    }
  }
  return buildResult(symbols, modules, grandTotal, summary);
}
