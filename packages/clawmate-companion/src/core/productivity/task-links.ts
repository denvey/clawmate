import { JsonCollectionStore } from "./store";

export interface TaskLink {
  localTaskId: string;
  feishuTaskId: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskLinkRepository {
  list(): Promise<TaskLink[]>;
  findByTaskId(taskId: string): Promise<TaskLink | undefined>;
  upsert(localTaskId: string, feishuTaskId: string): Promise<TaskLink>;
  remove(localTaskId: string, feishuTaskId: string): Promise<void>;
}

export interface TaskLinkRepositoryOptions {
  rootDir?: string;
  workspaceId?: string;
  legacyAgentId?: string;
}

export class JsonTaskLinkRepository implements TaskLinkRepository {
  private readonly store: JsonCollectionStore<TaskLink>;

  constructor(options: TaskLinkRepositoryOptions = {}) {
    this.store = new JsonCollectionStore<TaskLink>({ ...options, fileName: "task-links.json" });
  }

  list(): Promise<TaskLink[]> {
    return this.store.list();
  }

  async findByTaskId(taskId: string): Promise<TaskLink | undefined> {
    return (await this.store.list()).find(
      (link) => link.localTaskId === taskId || link.feishuTaskId === taskId,
    );
  }

  upsert(localTaskId: string, feishuTaskId: string): Promise<TaskLink> {
    return this.store.transaction((items) => {
      const now = new Date().toISOString();
      const existing = items.find(
        (link) => link.localTaskId === localTaskId && link.feishuTaskId === feishuTaskId,
      );
      const link: TaskLink = {
        localTaskId,
        feishuTaskId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      return {
        items: [
          ...items.filter((candidate) => (
            candidate.localTaskId !== localTaskId
            && candidate.feishuTaskId !== feishuTaskId
          )),
          link,
        ],
        result: link,
      };
    });
  }

  async remove(localTaskId: string, feishuTaskId: string): Promise<void> {
    await this.store.transaction((items) => ({
      items: items.filter((link) => (
        link.localTaskId !== localTaskId || link.feishuTaskId !== feishuTaskId
      )),
      result: undefined,
    }));
  }
}

export class MemoryTaskLinkRepository implements TaskLinkRepository {
  private links: TaskLink[] = [];

  async list(): Promise<TaskLink[]> {
    return this.links.map((link) => ({ ...link }));
  }

  async findByTaskId(taskId: string): Promise<TaskLink | undefined> {
    return this.links.find(
      (link) => link.localTaskId === taskId || link.feishuTaskId === taskId,
    );
  }

  async upsert(localTaskId: string, feishuTaskId: string): Promise<TaskLink> {
    const now = new Date().toISOString();
    const existing = this.links.find(
      (link) => link.localTaskId === localTaskId && link.feishuTaskId === feishuTaskId,
    );
    const link = { localTaskId, feishuTaskId, createdAt: existing?.createdAt ?? now, updatedAt: now };
    this.links = [
      ...this.links.filter((candidate) => (
        candidate.localTaskId !== localTaskId && candidate.feishuTaskId !== feishuTaskId
      )),
      link,
    ];
    return link;
  }

  async remove(localTaskId: string, feishuTaskId: string): Promise<void> {
    this.links = this.links.filter((link) => (
      link.localTaskId !== localTaskId || link.feishuTaskId !== feishuTaskId
    ));
  }
}
