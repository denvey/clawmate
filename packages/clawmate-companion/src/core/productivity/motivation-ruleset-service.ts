import crypto from "node:crypto";
import {
  parseMotivationRulesDraft,
  summarizeMotivationRules,
  XINMO_DEFAULT_RULES,
  type MotivationRules,
  type MotivationRulesSummary,
} from "./motivation-rules";
import { JsonCollectionStore } from "./store";

export interface MotivationRulesetRef {
  rulesetId: string;
  version: number;
}

export interface MotivationRulesetVersion extends MotivationRulesetRef {
  name: string;
  description?: string;
  rules: MotivationRules;
  summary: MotivationRulesSummary;
  createdAt: string;
  builtIn: boolean;
}

export interface ActiveMotivationRuleset extends MotivationRulesetVersion {
  activatedAt: string | null;
}

export interface MotivationRulesetProposal extends MotivationRulesetRef {
  proposalId: string;
  name: string;
  description?: string;
  rules: MotivationRules;
  summary: MotivationRulesSummary;
  status: "pending" | "activated";
  createdAt: string;
  activatedAt?: string;
}

interface StoredMotivationRulesetVersion extends MotivationRulesetRef {
  name: string;
  description?: string;
  rules: MotivationRules;
  createdAt: string;
}

interface MotivationRulesetActivation extends MotivationRulesetRef {
  activatedAt: string;
}

interface MotivationRulesetRegistryRecord {
  id: "motivation-rulesets";
  revision: number;
  createdAt: string;
  updatedAt: string;
  active: MotivationRulesetActivation | null;
  versions: StoredMotivationRulesetVersion[];
  proposals: MotivationRulesetProposal[];
  activations: MotivationRulesetActivation[];
}

export interface MotivationRulesetServiceOptions {
  rootDir?: string;
  workspaceId?: string;
  legacyAgentId?: string;
  now?: () => Date;
}

export interface ProposeMotivationRulesetInput {
  rulesetId: string;
  name: string;
  description?: string;
  rules: unknown;
}

export interface MotivationRulesetActivationResult {
  changed: boolean;
  active: ActiveMotivationRuleset;
  proposal?: MotivationRulesetProposal;
}

export const XINMO_DEFAULT_RULESET_REF: MotivationRulesetRef = {
  rulesetId: "xinmo-default",
  version: 1,
};

const RULESET_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

function normalizeRulesetId(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!RULESET_ID_PATTERN.test(normalized)) {
    throw new Error("rulesetId 必须是 1-48 位小写字母、数字或连字符，且不能以连字符开头或结尾");
  }
  if (normalized === XINMO_DEFAULT_RULESET_REF.rulesetId) throw new Error("xinmo-default 是保留的内置规则集 ID");
  return normalized;
}

function normalizeName(value: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error("name 不能为空");
  if (normalized.length > 80) throw new Error("name 不能超过 80 个字符");
  return normalized;
}

function normalizeDescription(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (!normalized) return undefined;
  if (normalized.length > 500) throw new Error("description 不能超过 500 个字符");
  return normalized;
}

function emptyRecord(timestamp: string): MotivationRulesetRegistryRecord {
  return {
    id: "motivation-rulesets",
    revision: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    active: null,
    versions: [],
    proposals: [],
    activations: [],
  };
}

function cloneRules(rules: MotivationRules): MotivationRules {
  return {
    completion: { ...rules.completion },
    streak: { ...rules.streak },
    focus: { ...rules.focus },
    tiers: {
      frogCompletionBonus: rules.tiers.frogCompletionBonus,
      overduePenalty: { ...rules.tiers.overduePenalty },
    },
    daily: { ...rules.daily },
    levels: rules.levels.map((level) => ({ ...level })),
  };
}

function builtInVersion(): MotivationRulesetVersion {
  const rules = cloneRules(XINMO_DEFAULT_RULES);
  return {
    ...XINMO_DEFAULT_RULESET_REF,
    name: "默认心魔",
    description: "兼容现有三青蛙、意志、连续与分层奖惩的内置玩法。",
    rules,
    summary: summarizeMotivationRules(rules),
    createdAt: new Date(0).toISOString(),
    builtIn: true,
  };
}

function toVersion(stored: StoredMotivationRulesetVersion): MotivationRulesetVersion {
  const rules = parseMotivationRulesDraft(stored.rules);
  return {
    rulesetId: stored.rulesetId,
    version: stored.version,
    name: stored.name,
    description: stored.description,
    rules,
    summary: summarizeMotivationRules(rules),
    createdAt: stored.createdAt,
    builtIn: false,
  };
}

function sameRef(left: MotivationRulesetRef | null | undefined, right: MotivationRulesetRef): boolean {
  return left?.rulesetId === right.rulesetId && left.version === right.version;
}

function resolveVersion(record: MotivationRulesetRegistryRecord | undefined, ref: MotivationRulesetRef): MotivationRulesetVersion {
  if (sameRef(ref, XINMO_DEFAULT_RULESET_REF)) return builtInVersion();
  const stored = record?.versions.find((item) => sameRef(item, ref));
  if (!stored) throw new Error(`规则版本不存在: ${ref.rulesetId}@${ref.version}`);
  return toVersion(stored);
}

function toActive(version: MotivationRulesetVersion, activation: MotivationRulesetActivation | null | undefined): ActiveMotivationRuleset {
  return {
    ...version,
    activatedAt: activation && sameRef(activation, version) ? activation.activatedAt : null,
  };
}

export class MotivationRulesetService {
  private readonly store: JsonCollectionStore<MotivationRulesetRegistryRecord>;
  private readonly now: () => Date;

  constructor(options: MotivationRulesetServiceOptions = {}) {
    this.store = new JsonCollectionStore<MotivationRulesetRegistryRecord>({
      rootDir: options.rootDir,
      workspaceId: options.workspaceId,
      legacyAgentId: options.legacyAgentId,
      fileName: "motivation-rulesets.json",
    });
    this.now = options.now ?? (() => new Date());
  }

  async getActive(): Promise<ActiveMotivationRuleset> {
    const record = (await this.store.list())[0];
    const ref = record?.active ?? XINMO_DEFAULT_RULESET_REF;
    return toActive(resolveVersion(record, ref), record?.active);
  }

  async listVersions(): Promise<MotivationRulesetVersion[]> {
    const record = (await this.store.list())[0];
    return [builtInVersion(), ...(record?.versions ?? []).map(toVersion)]
      .sort((left, right) => left.rulesetId.localeCompare(right.rulesetId) || left.version - right.version);
  }

  async resolveVersion(ref: MotivationRulesetRef): Promise<MotivationRulesetVersion> {
    return resolveVersion((await this.store.list())[0], ref);
  }

  async propose(input: ProposeMotivationRulesetInput): Promise<{
    proposal: MotivationRulesetProposal;
    active: ActiveMotivationRuleset;
  }> {
    const rulesetId = normalizeRulesetId(input.rulesetId);
    const name = normalizeName(input.name);
    const description = normalizeDescription(input.description);
    const rules = parseMotivationRulesDraft(input.rules);
    const timestamp = this.now().toISOString();
    return this.store.transaction((items) => {
      const record = items[0] ? { ...items[0] } : emptyRecord(timestamp);
      const versions = [...(record.versions ?? [])];
      const proposals = [...(record.proposals ?? [])];
      const maxVersion = Math.max(
        0,
        ...versions.filter((item) => item.rulesetId === rulesetId).map((item) => item.version),
        ...proposals.filter((item) => item.rulesetId === rulesetId).map((item) => item.version),
      );
      const proposal: MotivationRulesetProposal = {
        proposalId: crypto.randomUUID(),
        rulesetId,
        version: maxVersion + 1,
        name,
        description,
        rules: cloneRules(rules),
        summary: summarizeMotivationRules(rules),
        status: "pending",
        createdAt: timestamp,
      };
      const next: MotivationRulesetRegistryRecord = {
        ...record,
        revision: record.revision + 1,
        updatedAt: timestamp,
        versions,
        proposals: [...proposals, proposal],
        activations: [...(record.activations ?? [])],
      };
      const activeRef = next.active ?? XINMO_DEFAULT_RULESET_REF;
      return {
        items: [next],
        result: {
          proposal,
          active: toActive(resolveVersion(next, activeRef), next.active),
        },
      };
    });
  }

  async activateProposal(proposalId: string, confirmed: boolean): Promise<MotivationRulesetActivationResult> {
    if (!confirmed) throw new Error("激活规则提议前需要用户明确确认 confirmed=true");
    const normalizedProposalId = proposalId.trim();
    if (!normalizedProposalId) throw new Error("proposalId 不能为空");
    const timestamp = this.now().toISOString();
    return this.store.transaction<MotivationRulesetActivationResult>((items) => {
      const record = items[0] ? { ...items[0] } : emptyRecord(timestamp);
      const proposals = [...(record.proposals ?? [])];
      const index = proposals.findIndex((item) => item.proposalId === normalizedProposalId);
      if (index < 0) throw new Error(`规则提议不存在: ${normalizedProposalId}`);
      const proposal = proposals[index];
      const ref = { rulesetId: proposal.rulesetId, version: proposal.version };
      if (proposal.status === "activated") {
        const activeRef = record.active ?? XINMO_DEFAULT_RULESET_REF;
        return {
          items: [record],
          result: {
            changed: false,
            active: toActive(resolveVersion(record, activeRef), record.active),
            proposal,
          },
        };
      }
      if ((record.versions ?? []).some((item) => sameRef(item, ref))) {
        throw new Error(`规则版本已经存在: ${ref.rulesetId}@${ref.version}`);
      }
      const activatedProposal: MotivationRulesetProposal = {
        ...proposal,
        status: "activated",
        activatedAt: timestamp,
      };
      proposals[index] = activatedProposal;
      const storedVersion: StoredMotivationRulesetVersion = {
        ...ref,
        name: proposal.name,
        description: proposal.description,
        rules: cloneRules(proposal.rules),
        createdAt: timestamp,
      };
      const activation = { ...ref, activatedAt: timestamp };
      const next: MotivationRulesetRegistryRecord = {
        ...record,
        revision: record.revision + 1,
        updatedAt: timestamp,
        active: activation,
        versions: [...(record.versions ?? []), storedVersion],
        proposals,
        activations: [...(record.activations ?? []), activation],
      };
      return {
        items: [next],
        result: {
          changed: true,
          active: toActive(toVersion(storedVersion), activation),
          proposal: activatedProposal,
        },
      };
    });
  }

  async activateVersion(ref: MotivationRulesetRef, confirmed: boolean): Promise<MotivationRulesetActivationResult> {
    if (!confirmed) throw new Error("切换规则版本前需要用户明确确认 confirmed=true");
    if (!Number.isInteger(ref.version) || ref.version < 1) throw new Error("version 必须是正整数");
    const normalizedRef: MotivationRulesetRef = {
      rulesetId: ref.rulesetId.trim().toLowerCase(),
      version: ref.version,
    };
    const timestamp = this.now().toISOString();
    return this.store.transaction<MotivationRulesetActivationResult>((items) => {
      const record = items[0] ? { ...items[0] } : emptyRecord(timestamp);
      const version = resolveVersion(record, normalizedRef);
      if (sameRef(record.active ?? XINMO_DEFAULT_RULESET_REF, normalizedRef)) {
        return {
          items: [record],
          result: { changed: false, active: toActive(version, record.active) },
        };
      }
      const activation = { ...normalizedRef, activatedAt: timestamp };
      const next: MotivationRulesetRegistryRecord = {
        ...record,
        revision: record.revision + 1,
        updatedAt: timestamp,
        active: activation,
        versions: [...(record.versions ?? [])],
        proposals: [...(record.proposals ?? [])],
        activations: [...(record.activations ?? []), activation],
      };
      return {
        items: [next],
        result: { changed: true, active: toActive(version, activation) },
      };
    });
  }
}
