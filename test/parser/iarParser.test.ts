import { describe, expect, it } from 'vitest';
import { detectFormat, findSymbolByAddress, parseHexAddress, parseMapFile } from '../../src/parser';

describe('IAR ILINK', () => {
  it('detects the ELF linker banner even when the tables are beyond the header scan', () => {
    expect(detectFormat('# IAR ELF Linker V9.20.2.320/W64 for ARM\n' + ' '.repeat(140000))).toBe('IAR');
  });

  it('keeps grouped digits in their own columns and prefers the linker footer (EMTools #7)', () => {
    const result = parseMapFile(`# IAR ELF Linker V7.70 for ARM
*** MODULE SUMMARY
***
    Module                  ro code  ro data  rw data
    ------                  -------  -------  -------
    app.o                     9 668    1 234    2 345
    buffer.o                                    1 024
    Total:                    9 668    1 234    3 369
    Grand Total:              9 668    1 234    3 369

*** ENTRY LIST
Entry                       Address   Size  Type      Object
run                      0x08000189   0x4e  Code  Gb  app.o [1]

  105 582 bytes of readonly  code memory
   20 882 bytes of readonly  data memory
   15 581 bytes of readwrite data memory`.replaceAll('\n', '\r\n'));

    expect(result.formatType).toBe('IAR');
    expect(result.modules).toEqual([
      { name: 'app.o', code: 9668, ro_data: 1234, rw_data: 2345, zi_data: 0 },
      { name: 'buffer.o', code: 0, ro_data: 0, rw_data: 1024, zi_data: 0 }
    ]);
    expect(result.symbols[0]).toMatchObject({ name: 'run', size: 78 });
    expect(result.totals).toEqual({
      code: 105582, roData: 20882, rwData: 15581, ziData: 0,
      flashUsed: 126464, ramUsed: 15581, flashTotal: 131072, ramTotal: 32768
    });
    expect(result.memoryRegions.map(r => r.used)).toEqual([126464, 15581]);
    expect(result.sources.modules.kind).toBe('official');
    expect(result.sources.totals.code.kind).toBe('official');
    expect(result.sources.totals.flashUsed.kind).toBe('computed');
    expect(result.sources.totals.ramUsed.kind).toBe('computed');
    expect(result.sources.totals.ziData.kind).toBe('unavailable');
    expect(result.sources.sections.kind).toBe('unavailable');
    expect(result.sources.memoryRegions.kind).toBe('inferred');
    expect(result.sources.totals.flashTotal.kind).toBe('inferred');
    expect(result.sources.totals.ramTotal.kind).toBe('inferred');
  });

  it('falls back to Grand Total before summing modules and skips library subtotals', () => {
    const { modules, totals, sources } = parseMapFile(`# IAR ELF Linker V9.20 for ARM
*** MODULE SUMMARY
    Module                  ro code  ro data  rw data
    main.o                    3'360      117    2'449
    Total:                    3'360      117    2'449
    Grand Total:              3'360      133    3'473`);
    expect(modules).toHaveLength(1);
    expect(totals).toMatchObject({ code: 3360, roData: 133, rwData: 3473 });
    expect(sources.totals.roData.kind).toBe('official');
  });

  it('sums modules when totals are absent and honors a blank middle column', () => {
    const { totals, sources } = parseMapFile(`# IAR ELF Linker V9.20 for ARM
*** MODULE SUMMARY
    Module                  ro code  ro data  rw data
    main.o                    3'360      117    2'449
    debug.o                     540               518
    Total:                    3'900      117    2'967`);
    expect(totals).toMatchObject({ code: 3900, roData: 117, rwData: 2967 });
    expect(sources.totals.code.kind).toBe('computed');
  });

  it('preserves the column order of compact and legacy module tables', () => {
    const compact = parseMapFile(`IAR Linker
*** MODULE SUMMARY
Module ro code ro data rw data
foo.o 12 34 56`);
    expect(compact.modules[0]).toMatchObject({ name: 'foo.o', code: 12, ro_data: 34, rw_data: 56 });

    const legacy = parseMapFile(`IAR Linker
*** MODULE SUMMARY
Module   Code   Data   Const
foo.o    9 668    1 234    2 345
*** ENTRY LIST
foo  0x08000189  1 024  Code  Gb`);
    expect(legacy.totals).toMatchObject({ code: 9668, roData: 2345, rwData: 1234 });
    expect(legacy.symbols[0].size).toBe(1024);
  });

  it('parses grouped addresses, hex lengths, wrapped names and entries without a length', () => {
    const { symbols, sources, memoryRegions } = parseMapFile(`# IAR ELF Linker V9.20 for ARM
*** ENTRY LIST
Entry                       Address   Size  Type      Object
-----                       -------   ----  ----      ------
main                     0x800'0189  0x100  Code  Gb  main.o [1]
long_dma_buffer_name_for_test
                        0x2000'0040   0x40  Data  Lc  io.o [1]
start                    0x800'0100         Code  Gb  boot.o [2]`);
    expect(symbols).toMatchObject([
      { name: 'main', address: 0x08000189, size: 256, type: '函数', scope: 'Global' },
      { name: 'long_dma_buffer_name_for_test', address: 0x20000040, size: 64, type: '变量', scope: 'Local' },
      { name: 'start', address: 0x08000100, size: 0 }
    ]);
    expect(sources.symbols.kind).toBe('official');
    expect(sources.totals.flashUsed.kind).toBe('unavailable');
    expect(memoryRegions).toEqual([]);
    expect(parseHexAddress("0x800'0288")).toBe(0x08000288);
    expect(parseHexAddress("0x800'02")).toBeNull();
    expect(findSymbolByAddress(symbols, 0x08000288)).toMatchObject({ name: 'main', offset: 255 });
  });

  it('distinguishes a reported zero from missing data in a partial summary', () => {
    const { totals, sources, memoryRegions } = parseMapFile(`  105 582 bytes of readonly  code memory
        0 bytes of readonly  data memory`);
    expect(totals.flashUsed).toBe(105582);
    expect(sources.totals.roData.kind).toBe('official');
    expect(sources.totals.rwData.kind).toBe('unavailable');
    expect(sources.totals.ramTotal.kind).toBe('unavailable');
    expect(memoryRegions.map(r => r.name)).toEqual(['FLASH']);
  });
});
