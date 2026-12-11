import type {
  IPathwayDependency,
  IPathwayStageDef,
  StageCategory,
} from "../../database/models/pathwayTemplate.model";
import type { IStudentStageRecord } from "../../database/models/studentPathway.model";
import { ValidationAppError } from "../../utils/appError";

export function validatePathwayDag(
  stages: Pick<IPathwayStageDef, "stageKey">[],
  dependencies: IPathwayDependency[]
): void {
  const keys = new Set<string>();
  for (const stage of stages) {
    if (keys.has(stage.stageKey)) {
      throw ValidationAppError(`Duplicate stage key '${stage.stageKey}' in pathway.`, {
        stages: [`Duplicate stageKey: ${stage.stageKey}`],
      });
    }
    keys.add(stage.stageKey);
  }

  const adj = new Map<string, string[]>();
  for (const key of keys) {
    adj.set(key, []);
  }

  for (const dep of dependencies) {
    if (!keys.has(dep.fromStageKey) || !keys.has(dep.toStageKey)) {
      throw ValidationAppError(
        `Dependency references unknown stage (${dep.fromStageKey} -> ${dep.toStageKey}).`,
        { dependencies: ["Unknown stageKey in dependency edge"] }
      );
    }
    if (dep.fromStageKey === dep.toStageKey) {
      throw ValidationAppError("Pathway stage cannot depend on itself.", {
        dependencies: [`Self-loop detected on ${dep.fromStageKey}`],
      });
    }
    adj.get(dep.fromStageKey)!.push(dep.toStageKey);
  }

  // 3-color DFS cycle detection: 0 = unvisited, 1 = visiting, 2 = visited
  const state = new Map<string, number>();
  for (const key of keys) state.set(key, 0);

  const dfs = (node: string): boolean => {
    state.set(node, 1);
    for (const next of adj.get(node) || []) {
      const nextState = state.get(next) ?? 0;
      if (nextState === 1) return true;
      if (nextState === 0 && dfs(next)) return true;
    }
    state.set(node, 2);
    return false;
  };

  for (const key of keys) {
    if (state.get(key) === 0 && dfs(key)) {
      throw ValidationAppError(
        "Circular dependency detected in pathway stages. Remove the cycle before saving or publishing.",
        { dependencies: ["PATHWAY_CYCLE_DETECTED"] }
      );
    }
  }
}

export interface CategoryProgress {
  category: StageCategory;
  label: string;
  total: number;
  completed: number;
  percentage: number;
}

const CATEGORY_LABELS: Record<StageCategory, string> = {
  documentation: "Documentation",
  credential_evaluation: "Credential Evaluation",
  administrative: "Administrative Activities",
  examination_prep: "Examination Preparation",
  regulatory_outcome: "Official Regulatory Outcomes",
};

const COMPLETED_STAGE_STATUSES = new Set(["Completed", "Verified"]);

export function computeSeparateProgress(
  stages: Pick<IStudentStageRecord, "category" | "stageStatus">[]
): CategoryProgress[] {
  const categories: StageCategory[] = [
    "documentation",
    "credential_evaluation",
    "administrative",
    "examination_prep",
    "regulatory_outcome",
  ];

  return categories.map((category) => {
    const applicable = stages.filter(
      (s) =>
        s.category === category &&
        s.stageStatus !== "Not Applicable" &&
        s.stageStatus !== "Cancelled"
    );
    const completed = applicable.filter((s) =>
      COMPLETED_STAGE_STATUSES.has(s.stageStatus)
    ).length;
    const percentage =
      applicable.length === 0 ? 0 : Math.round((completed / applicable.length) * 100);

    return {
      category,
      label: CATEGORY_LABELS[category],
      total: applicable.length,
      completed,
      percentage,
    };
  });
}

export function stripConfidentialNotesForStudent<
  T extends { stages: IStudentStageRecord[] }
>(pathway: T) {
  return {
    ...pathway,
    stages: pathway.stages.map((s) => {
      const {
        confidentialInternalNotes: _omittedNotes,
        internalCompetencyScore: _omittedScore,
        changeLog: _omittedChangeLog,
        ...safeStage
      } = s;
      return safeStage;
    }),
  };
}
