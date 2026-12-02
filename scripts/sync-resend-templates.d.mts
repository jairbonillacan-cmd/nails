export interface ResendTemplateDefinition {
  alias: string;
  name: string;
  subject: string;
  html: string;
  text: string;
  variables: ReadonlyArray<{ key: string; type: string; fallback: string | number }>;
}

export declare const RESEND_TEMPLATES: ReadonlyArray<ResendTemplateDefinition>;
