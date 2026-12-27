import * as vscode from 'vscode';
import { DataSource, MapParseResult } from '../parser/types';
import { getConfig } from '../config';
import { moduleFlashSize, moduleRamSize } from '../utils/moduleSize';
import { MapTreeItem, SummaryItem, ModuleItem, ModuleDetailItem, SymbolItem, MemoryRegionItem, AddressLookupItem } from './treeItems';
import { SymbolFilterManager } from './symbolFilter';

export class MapTreeProvider implements vscode.TreeDataProvider<MapTreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<MapTreeItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  dispose(): void {
    this._onDidChangeTreeData.dispose();
  }

  private data: MapParseResult | null = null;
  readonly filter = new SymbolFilterManager();
  private sortMode: 'flash' | 'code' | 'name' | 'ram' = 'flash';

  refresh(data: MapParseResult): void {
    this.data = data;
    this._onDidChangeTreeData.fire(undefined);
  }

  clear(): void {
    this.data = null;
    this._onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: MapTreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: MapTreeItem): MapTreeItem[] {
    if (!this.data) return [];

    if (!element) {
      const { totals, sources } = this.data;
      return [
        new SummaryItem(`Format: ${this.data.formatType} [${sourceLabel(this.data.sources.formatType)}]`),
        new SummaryItem(`Flash: ${usageLabel(totals.flashUsed, totals.flashTotal, sources.totals.flashUsed, sources.totals.flashTotal)}`),
        new SummaryItem(`RAM: ${usageLabel(totals.ramUsed, totals.ramTotal, sources.totals.ramUsed, sources.totals.ramTotal)}`),
        new SummaryItem(`Symbols: ${countLabel(this.data.symbols.length, sources.symbols)}`),
        new SummaryItem(`Modules: ${countLabel(this.data.modules.length, sources.modules)}`),
        ...this.getModuleRoots(),
        ...this.getSymbolItems(),
        ...this.getRegionItems(),
        new AddressLookupItem(),
      ];
    }

    if (element instanceof ModuleItem) {
      return [
        new ModuleDetailItem(`Code: ${element.module.code}`),
        new ModuleDetailItem(`RO Data: ${element.module.ro_data}`),
        new ModuleDetailItem(`RW Data: ${element.module.rw_data}`),
        new ModuleDetailItem(`ZI Data: ${element.ziLabel}`),
      ];
    }

    return [];
  }

  private getModuleRoots(): MapTreeItem[] {
    if (!this.data) return [];
    const data = this.data;
    const sorted = [...data.modules].sort((a, b) => {
      switch (this.sortMode) {
        case 'flash': return moduleFlashSize(b, data.formatType) - moduleFlashSize(a, data.formatType);
        case 'code': return b.code - a.code;
        case 'ram': return moduleRamSize(b, data.formatType) - moduleRamSize(a, data.formatType);
        case 'name': return a.name.localeCompare(b.name);
      }
    });
    return sorted.map(m => new ModuleItem(m, data));
  }

  private getSymbolItems(): MapTreeItem[] {
    if (!this.data) return [];
    const filtered = this.data.symbols.filter(s => this.filter.matches(s.type, s.section));
    return filtered.slice(0, 500).map(s => new SymbolItem(s));
  }

  private getRegionItems(): MapTreeItem[] {
    if (!this.data) return [];
    const config = getConfig();
    return this.data.memoryRegions.map(r => new MemoryRegionItem(r, config.warningThreshold, config.criticalThreshold));
  }

  setSortMode(mode: 'flash' | 'code' | 'name' | 'ram'): void {
    this.sortMode = mode;
    this._onDidChangeTreeData.fire(undefined);
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  return `${(bytes / 1024).toFixed(1)}KB`;
}

function usageLabel(used: number, total: number, usedSource: DataSource, totalSource: DataSource): string {
  if (usedSource.kind === 'unavailable') return 'N/A';
  const capacity = totalSource.kind === 'unavailable' || total <= 0
    ? 'N/A'
    : `${formatBytes(total)} (${((used / total) * 100).toFixed(1)}%)`;
  return `${formatBytes(used)} / ${capacity} [${sourceLabel(usedSource)} / ${sourceLabel(totalSource)}]`;
}

function sourceLabel(source: DataSource): string {
  return source.kind === 'unavailable' ? 'N/A' : source.label;
}

function countLabel(count: number, source: DataSource): string {
  return source.kind === 'unavailable' ? 'N/A' : `${count} [${sourceLabel(source)}]`;
}
