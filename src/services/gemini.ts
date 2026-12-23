export {
  ExtractedExamScopeItemSchema,
  ExtractedHomeworkItemSchema,
  ExtractedSectionItemSchema,
  extractExamScopeFromImage,
  extractHomeworkFromImage,
  extractSectionsFromImage,
  type ExtractedExamScopeItem,
  type ExtractedHomeworkItem,
  type ExtractedSectionItem,
} from "./prompts/homeworkPrompt";

export {
  AiConsultResultSchema,
  consultAiPlan,
  consultStudyFramework,
  type AiConsultResult,
  type ConsultAiPlanInput,
  type ConsultStudyFrameworkInput,
} from "./prompts/consultPrompt";
