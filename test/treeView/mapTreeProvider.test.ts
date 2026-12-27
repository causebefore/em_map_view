import { describe, it, expect, vi } from 'vitest';
import { parseMapFile } from '../../src/parser';
import { MapTreeProvider } from '../../src/treeView/mapTreeProvider';

vi.mock('vscode', () => {
  class TreeItem {
    label: string;
    collapsibleState: number;
    constructor(label: string, collapsibleState?: number) {
      this.label = label;
      this.collapsibleState = collapsibleState ?? 0;
    }
  }

  return {
    workspace: { getConfiguration: () => ({ get: (_name: string, fallback: number) => fallback }) },
    EventEmitter: vi.fn().mockImplementation(() => ({
      event: vi.fn(),
      fire: vi.fn(),
      dispose: vi.fn(),
    })),
    TreeItem,
    TreeItemCollapsibleState: {
      None: 0,
      Collapsed: 1,
    },
    ThemeIcon: vi.fn(),
    ThemeColor: vi.fn(),
  };
});

describe('MapTreeProvider', () => {
  it('should have a dispose method that disposes the EventEmitter', () => {
    const provider = new MapTreeProvider();

    expect(typeof provider.dispose).toBe('function');

    // Calling dispose should not throw
    expect(() => provider.dispose()).not.toThrow();
  });

  it('ranks IAR Flash and RAM independently and distinguishes unavailable ZI from zero', () => {
    const provider = new MapTreeProvider();
    provider.refresh(parseMapFile(`# IAR ELF Linker V9.20 for ARM
*** MODULE SUMMARY
    Module                  ro code  ro data  rw data
    buffer.o                                    2'048
    main.o                      512      128       64`));

    const items = provider.getChildren();
    const modules = items.filter(item => item.itemType === 'module');
    expect(items[1].label).toContain('Flash: 640B / 64.0KB');
    expect(items[1].label).toContain('Inferred');
    expect(modules[0].label).toBe('main.o (640B, 1.0%)');
    expect(modules[1].label).toBe('buffer.o (0B, 0.0%)');
    expect(modules[0].tooltip).toContain('ZI: N/A');
    expect(provider.getChildren(modules[0]).map(item => item.label)).toContain('ZI Data: N/A');
    provider.setSortMode('ram');
    expect(provider.getChildren().find(item => item.itemType === 'module')?.label).toContain('buffer.o');
  });

  it('does not display a zero count or usage for absent IAR tables', () => {
    const provider = new MapTreeProvider();
    provider.refresh(parseMapFile('IAR Linker V9.40'));
    expect(provider.getChildren().map(item => item.label)).toEqual(expect.arrayContaining([
      'Flash: N/A', 'RAM: N/A', 'Symbols: N/A', 'Modules: N/A'
    ]));
  });

  it('keeps initialized RW in Keil Flash and displays actual ZI', () => {
    const provider = new MapTreeProvider();
    provider.refresh(parseMapFile(`Image component sizes
      Code (inc. data)   RO Data    RW Data    ZI Data      Debug   Object Name
       512          0        128         64        256          0   main.o
       512          0        128         64        256          0   Grand Totals`));
    const item = provider.getChildren().find(item => item.itemType === 'module');
    expect(item?.label).toContain('main.o (704B, ');
    expect(item?.tooltip).toContain('ZI: 256');
  });
});
