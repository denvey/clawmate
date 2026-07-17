import { ClawMateError } from "../errors";
import { JsonCollectionStore } from "./store";
import type {
  FeishuTaskScope,
  ProductivityDataSourceMode,
  ProductivityDataSources,
  UpdateProductivityDataSourcesInput,
} from "./types";

export interface ProductivityDataSourcePolicyOptions {
  rootDir?: string;
  workspaceId?: string;
  legacyAgentId?: string;
  defaultOkrMode?: ProductivityDataSourceMode;
  defaultTaskMode?: ProductivityDataSourceMode;
  defaultTaskScope?: FeishuTaskScope;
  now?: () => Date;
}

function normalizedMode(value: unknown, fallback: ProductivityDataSourceMode): ProductivityDataSourceMode {
  return value === "local" || value === "remote" || value === "merge" ? value : fallback;
}

function normalizedTaskScope(value: unknown, fallback: FeishuTaskScope): FeishuTaskScope {
  return value === "assigned" || value === "related" ? value : fallback;
}

export function dataSourceModeFromProvider(value: string | undefined): ProductivityDataSourceMode {
  if (value === "feishu") return "remote";
  if (value === "merge") return "merge";
  return "local";
}

export class ProductivityDataSourcePolicyService {
  private readonly store: JsonCollectionStore<ProductivityDataSources>;
  private readonly defaults: ProductivityDataSources;
  private readonly now: () => Date;
  private cached: ProductivityDataSources;
  private loaded = false;
  private loadPromise?: Promise<ProductivityDataSources>;

  constructor(options: ProductivityDataSourcePolicyOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.defaults = {
      revision: 1,
      updatedAt: new Date(0).toISOString(),
      okrMode: options.defaultOkrMode ?? "local",
      taskMode: options.defaultTaskMode ?? "local",
      taskScope: options.defaultTaskScope ?? "related",
    };
    this.cached = this.defaults;
    this.store = new JsonCollectionStore<ProductivityDataSources>({
      rootDir: options.rootDir,
      workspaceId: options.workspaceId,
      legacyAgentId: options.legacyAgentId,
      fileName: "data-sources.json",
    });
  }

  current(): ProductivityDataSources {
    return { ...this.cached };
  }

  async get(): Promise<ProductivityDataSources> {
    if (this.loaded) return this.current();
    if (!this.loadPromise) {
      this.loadPromise = this.store.list().then((items) => {
        const stored = items[0];
        this.cached = stored ? {
          revision: Math.max(1, Number(stored.revision) || 1),
          updatedAt: typeof stored.updatedAt === "string" ? stored.updatedAt : this.defaults.updatedAt,
          okrMode: normalizedMode(stored.okrMode, this.defaults.okrMode),
          taskMode: normalizedMode(stored.taskMode, this.defaults.taskMode),
          taskScope: normalizedTaskScope(stored.taskScope, this.defaults.taskScope),
        } : this.defaults;
        this.loaded = true;
        return this.current();
      }).finally(() => {
        this.loadPromise = undefined;
      });
    }
    return this.loadPromise;
  }

  async update(input: UpdateProductivityDataSourcesInput): Promise<ProductivityDataSources> {
    await this.get();
    return this.store.transaction((items) => {
      const current = items[0] ?? this.cached;
      if (input.expectedRevision !== undefined && current.revision !== input.expectedRevision) {
        throw new ClawMateError("数据源设置已更新，请刷新后重试", {
          code: "XINMO_REVISION_CONFLICT",
          details: { expectedRevision: input.expectedRevision, actualRevision: current.revision },
        });
      }
      const next: ProductivityDataSources = {
        revision: current.revision + 1,
        updatedAt: this.now().toISOString(),
        okrMode: normalizedMode(input.okrMode, current.okrMode),
        taskMode: normalizedMode(input.taskMode, current.taskMode),
        taskScope: normalizedTaskScope(input.taskScope, current.taskScope),
      };
      this.cached = next;
      this.loaded = true;
      return { items: [next], result: { ...next } };
    });
  }
}
