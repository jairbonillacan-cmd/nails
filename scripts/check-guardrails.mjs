import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');

const GENERATED_SKIP_PREFIXES = [
  'src/astryx-themes.ts',
  'src/themes/',
];

const ASTRYX_BOUNDARY_EXEMPT = new Set([
  'src/app/layout.tsx',
  'src/app/manifest.ts',
]);

const SATORI_OG_IMAGE_RE = /^src\/app\/(?:.+\/)?(?:opengraph|twitter)-image\.tsx$/;

const PURE_DOMAIN_FILES = new Set([
  'src/lib/types.ts',
  'src/lib/format.ts',
  'src/lib/ics.ts',
  'src/lib/public-dto.ts',
  'src/lib/sanitize.ts',
  'src/lib/clock.ts',
  'src/lib/qr.ts',
  'src/lib/contrast.ts',
  'src/lib/admin-links.ts',
  'src/lib/attribution.ts',
  'src/lib/errors/humanize.ts',
]);

const PUBLIC_NO_FULL_SNAPSHOT_EXACT = new Set([
  'src/app/page.tsx',
  'src/app/links/page.tsx',
  'src/app/sitemap.ts',
]);

const PUBLIC_NO_FULL_SNAPSHOT_PREFIXES = [
  'src/app/reservar/',
  'src/app/cita/',
  'src/app/mis-citas/',
  'src/app/api/bookings/manage/',
  'src/app/api/client-portal/',
];

function isPublicNoFullSnapshotRoute(rel) {
  if (PUBLIC_NO_FULL_SNAPSHOT_EXACT.has(rel)) return true;
  return PUBLIC_NO_FULL_SNAPSHOT_PREFIXES.some((prefix) => rel.startsWith(prefix));
}

function getJsxStringAttrValue(attrs, attrName) {
  for (const prop of attrs.properties) {
    if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name) || prop.name.text !== attrName) {
      continue;
    }
    const init = prop.initializer;
    if (!init) return null;
    if (ts.isStringLiteral(init)) return init.text;
    if (ts.isJsxExpression(init) && init.expression) {
      if (
        ts.isStringLiteral(init.expression) ||
        ts.isNoSubstitutionTemplateLiteral(init.expression)
      ) {
        return init.expression.text;
      }
    }
  }
  return null;
}

function isDirectPromiseCachePropertyType(typeRefNode) {
  let seenPropertySignature = false;
  let cur = typeRefNode.parent;
  while (cur) {
    if (ts.isFunctionTypeNode(cur) || ts.isMethodSignature(cur)) {
      return false;
    }
    if (ts.isPropertySignature(cur)) {
      seenPropertySignature = true;
    } else if (
      seenPropertySignature &&
      (ts.isInterfaceDeclaration(cur) || ts.isTypeLiteralNode(cur))
    ) {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

function isHistoryStateCall(expr) {
  const callee = unwrapExpression(expr);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const methodName = callee.name.text;
  if (methodName !== 'pushState' && methodName !== 'replaceState') return false;
  const target = unwrapExpression(callee.expression);
  if (ts.isIdentifier(target) && target.text === 'history') return true;
  if (ts.isPropertyAccessExpression(target) && target.name.text === 'history') return true;
  return false;
}

const PUBLIC_UI_DTO_BOUNDARY_FILES = new Set([
  'src/app/page.tsx',
  'src/components/LandingView.tsx',
  'src/components/BookingWidget.tsx',
  'src/components/ManageBookingView.tsx',
]);

const INTERNAL_DTO_FIELDS = new Set([
  'commissionPercent',
  'defaultCommissionPercent',
  'notificationEmail',
]);

const SAFE_HTML_FORMAT_CALLEES = new Set([
  'Number',
  'formatCurrency',
  'formatPrice',
  'formatDateLongInTimezone',
  'formatTimeInTimezone',
  'getDateKeyInTimezone',
]);

const SAFE_HTML_STRING_METHODS = new Set([
  'replace',
  'replaceAll',
  'trim',
  'trimStart',
  'trimEnd',
  'toLowerCase',
  'toUpperCase',
  'slice',
]);

const SAFE_HTML_NUMERIC_METHODS = new Set([
  'toFixed',
  'toPrecision',
  'toLocaleString',
]);

const HTML_CLOSING_TAG_RE = /<\/[a-z][a-z0-9-]*\s*>/i;
const HTML_SELF_CLOSING_TAG_RE = /<[a-z][a-z0-9-]*(?:\s+[^>]*)?\/>/i;
const HTML_KNOWN_OPEN_TAG_RE =
  /<(?:div|span|p|a|h[1-6]|ul|ol|li|table|tr|td|th|thead|tbody|strong|em|b|i|br|hr|img|section|header|footer|main|article|html|head|body|style|blockquote|pre|code)\b[^>]*>/i;

const FORBIDDEN_DOMAIN_PACKAGES = [
  'react',
  'react-dom',
  'next',
  '@supabase/',
];

const HTTP_HANDLER_NAMES = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);

const PRIVILEGED_PUBLIC_BOOKING_FIELDS = new Set([
  'forceConfirmed',
  'source',
  'role',
]);

const ZOD_OBJECT_METHODS = new Set([
  'object',
  'strictObject',
  'looseObject',
  'extend',
]);

const INPLACE_ARRAY_METHODS = new Set([
  'sort',
  'reverse',
  'splice',
]);

const SNAPSHOT_MUTATING_ARRAY_METHODS = new Set([
  'push',
  'pop',
  'shift',
  'unshift',
  'splice',
  'sort',
  'reverse',
  'fill',
  'copyWithin',
]);

const SNAPSHOT_SHALLOW_COPY_METHODS = new Set([
  'filter',
  'slice',
  'toSorted',
  'toReversed',
  'toSpliced',
  'concat',
  'values',
]);

const SNAPSHOT_ELEMENT_ACCESS_METHODS = new Set([
  'find',
  'findLast',
  'at',
]);

const SNAPSHOT_CALLBACK_METHODS = new Set([
  'forEach',
  'map',
  'filter',
  'find',
  'findLast',
  'some',
  'every',
]);

const ASSIGNMENT_OPERATORS = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.PlusEqualsToken,
  ts.SyntaxKind.MinusEqualsToken,
  ts.SyntaxKind.AsteriskEqualsToken,
  ts.SyntaxKind.AsteriskAsteriskEqualsToken,
  ts.SyntaxKind.SlashEqualsToken,
  ts.SyntaxKind.PercentEqualsToken,
  ts.SyntaxKind.LessThanLessThanEqualsToken,
  ts.SyntaxKind.GreaterThanGreaterThanEqualsToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  ts.SyntaxKind.AmpersandEqualsToken,
  ts.SyntaxKind.BarEqualsToken,
  ts.SyntaxKind.CaretEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

const HEX_COLOR_RE = /#[0-9a-fA-F]{3,8}\b/;
const PX_UNIT_RE = /\b\d+(?:\.\d+)?px\b/i;
const DEMO_BYPASS_HEADER_RE = /^x-[a-z0-9-]*demo[a-z0-9-]*$/i;
const SECRET_ENV_NAME_RE = /(SECRET|TOKEN|KEY|PASSWORD)/i;
const LOCALHOST_URL_RE = /https?:\/\/localhost(?::\d+)?(?=$|\/|[?#\s'"`])|https?:\/\/localhost:$/i;
const RAW_ADMIN_LINK_RE =
  /(?:^|[^a-zA-Z0-9_/-])(?:https?:\/\/[^/\s'"`]+)?\/admin(?:\/[a-z0-9-]+)*\?/i;

const SEO_NO_LOCALHOST_FILES = new Set([
  'src/app/robots.ts',
  'src/app/sitemap.ts',
  'src/app/layout.tsx',
]);

const ADMIN_FORM_DIALOG_SELF_MANAGED = new Set([
  'src/components/admin/citas/CheckoutDrawerDialog.tsx',
  'src/components/admin/ajustes/OwnerPinDialog.tsx',
]);

const ADMIN_ENTRANCE_FX_RE = /(?:^|\s)(?:fx-fade-up|fx-stagger|fx-step-in|fx-drawer-in|ad-enter)(?=\s|$)/;

function isAdminUiFile(rel) {
  return rel.startsWith('src/components/admin/') || rel.startsWith('src/app/admin/');
}

function isRawAdminFormDialog(node) {
  if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return false;
  if (!ts.isIdentifier(node.tagName) || node.tagName.text !== 'Dialog') return false;
  return node.attributes.properties.some((attr) => {
    if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name) || attr.name.text !== 'purpose') {
      return false;
    }
    const init = attr.initializer;
    if (!init) return false;
    if (ts.isStringLiteral(init)) return init.text === 'form';
    return (
      ts.isJsxExpression(init) &&
      init.expression !== undefined &&
      getStringLiteralValue(init.expression) === 'form'
    );
  });
}

const SENSITIVE_ADMIN_SECRET_FIELDS = new Set([
  'ownerPinHash',
  'accessTokenEncrypted',
  'refreshTokenEncrypted',
]);

const ADMIN_SECRET_SANITIZER_CALLEES = new Set([
  'toAdminSettingsDTO',
  'toPublicSettingsDTO',
  'toAdminCalendarConnectionDTO',
]);

const RAW_SETTINGS_PRODUCERS = new Set([
  'updateSalonSettings',
]);

const RAW_CALENDAR_PRODUCERS = new Set([
  'updateCalendarConnection',
]);

const RAW_SETTINGS_CONTAINER_PRODUCERS = new Set([
  'saveOnboardingSetup',
]);

function isSeoNoLocalhostFile(rel) {
  if (isTestFile(rel)) return false;
  return SEO_NO_LOCALHOST_FILES.has(rel) || rel.startsWith('src/lib/seo/');
}

function toPosix(filePath) {
  return filePath.replace(/\\/g, '/');
}

function isTestFile(rel) {
  return /\.test\.(ts|tsx)$/.test(rel);
}

function isPureDomainFile(rel) {
  return (
    PURE_DOMAIN_FILES.has(rel) ||
    rel.startsWith('src/lib/contracts/') ||
    rel.startsWith('src/lib/availability/') ||
    rel.startsWith('src/lib/booking/') ||
    rel.startsWith('src/lib/loyalty/') ||
    rel.startsWith('src/lib/payments/') ||
    rel.startsWith('src/lib/notifications/') ||
    rel.startsWith('src/lib/metrics/') ||
    rel.startsWith('src/lib/analytics/')
  );
}

function isProductUiFile(rel) {
  return rel.startsWith('src/app/') || rel.startsWith('src/components/');
}

function isAstryxBoundaryExempt(rel) {
  return ASTRYX_BOUNDARY_EXEMPT.has(rel) || SATORI_OG_IMAGE_RE.test(rel);
}

function isPublicUiDtoBoundaryFile(rel) {
  if (isTestFile(rel)) return false;
  return (
    PUBLIC_UI_DTO_BOUNDARY_FILES.has(rel) ||
    rel.startsWith('src/app/reservar/') ||
    SATORI_OG_IMAGE_RE.test(rel)
  );
}

function isAdminRouteRequiringAuth(rel) {
  return (
    rel.startsWith('src/app/api/admin/') &&
    rel.endsWith('/route.ts') &&
    rel !== 'src/app/api/admin/session/route.ts'
  );
}

const API_ROUTE_PROTECTION_EXEMPT = new Set([
  'src/app/api/integrations/google/callback/route.ts',
]);

const API_ROUTE_GUARD_CALLEES = new Set([
  'requireAdmin',
  'checkRateLimit',
  'checkEdgeAwareRateLimit',
]);

function isPublicApiRouteRequiringGuard(rel) {
  return (
    rel.startsWith('src/app/api/') &&
    rel.endsWith('/route.ts') &&
    !rel.startsWith('src/app/api/admin/') &&
    !rel.startsWith('src/app/api/cron/') &&
    !rel.startsWith('src/app/api/webhooks/') &&
    !API_ROUTE_PROTECTION_EXEMPT.has(rel)
  );
}

function checkPublicApiRouteGuard(rel, sf, addViolation) {
  let guarded = false;
  function scan(node) {
    if (guarded) return;
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const name = ts.isIdentifier(expr)
        ? expr.text
        : ts.isPropertyAccessExpression(expr)
          ? expr.name.text
          : null;
      if (name && API_ROUTE_GUARD_CALLEES.has(name)) {
        guarded = true;
        return;
      }
    }
    ts.forEachChild(node, scan);
  }
  scan(sf);
  if (!guarded) {
    addViolation(
      rel,
      1,
      1,
      'api-route-protected',
      `La ruta pública ${rel} debe llamar a checkRateLimit/checkEdgeAwareRateLimit o requireAdmin (o agregarse con motivo a API_ROUTE_PROTECTION_EXEMPT).`,
    );
  }
}

function walkSourceFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkSourceFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      const rel = toPosix(path.relative(ROOT, full));
      if (
        GENERATED_SKIP_PREFIXES.some(
          (prefix) => rel === prefix || rel.startsWith(prefix),
        )
      ) {
        continue;
      }
      out.push({ full, rel });
    }
  }
  return out;
}

function getLineCol(sf, pos) {
  const clamped = Math.max(0, Math.min(pos, sf.text.length));
  const { line, character } = sf.getLineAndCharacterOfPosition(clamped);
  return { line: line + 1, col: character + 1 };
}

function resolveImportToRel(fromFullPath, specifier) {
  if (specifier.startsWith('@/')) {
    return toPosix(path.join('src', specifier.slice(2)));
  }
  if (specifier.startsWith('.')) {
    const resolved = path.resolve(path.dirname(fromFullPath), specifier);
    return toPosix(path.relative(ROOT, resolved));
  }
  return null;
}

function unwrapExpression(expr) {
  let current = expr;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function getStringLiteralValue(node) {
  const unwrapped = unwrapExpression(node);
  if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) {
    return unwrapped.text;
  }
  return null;
}

function getPropertyNameText(nameNode) {
  if (ts.isIdentifier(nameNode)) return nameNode.text;
  if (ts.isStringLiteral(nameNode) || ts.isNoSubstitutionTemplateLiteral(nameNode)) {
    return nameNode.text;
  }
  return null;
}

function getEntityNameRightmostText(typeName) {
  if (ts.isIdentifier(typeName)) return typeName.text;
  if (ts.isQualifiedName(typeName)) return typeName.right.text;
  return null;
}

function getCalleeMethodName(expr) {
  if (ts.isPropertyAccessExpression(expr)) {
    return expr.name.text;
  }
  if (ts.isElementAccessExpression(expr) && expr.argumentExpression) {
    return getStringLiteralValue(expr.argumentExpression);
  }
  return null;
}

function isProcessEnvExpression(expr) {
  const unwrapped = unwrapExpression(expr);
  return (
    ts.isPropertyAccessExpression(unwrapped) &&
    ts.isIdentifier(unwrapped.expression) &&
    unwrapped.expression.text === 'process' &&
    unwrapped.name.text === 'env'
  );
}

function extractSecretEnvName(expr) {
  const unwrapped = unwrapExpression(expr);

  if (ts.isPropertyAccessExpression(unwrapped) && isProcessEnvExpression(unwrapped.expression)) {
    const name = unwrapped.name.text;
    return SECRET_ENV_NAME_RE.test(name) ? name : null;
  }

  if (ts.isElementAccessExpression(unwrapped) && isProcessEnvExpression(unwrapped.expression)) {
    const key = unwrapped.argumentExpression
      ? getStringLiteralValue(unwrapped.argumentExpression)
      : null;
    return key && SECRET_ENV_NAME_RE.test(key) ? key : null;
  }

  if (
    ts.isCallExpression(unwrapped) &&
    ts.isPropertyAccessExpression(unwrapped.expression)
  ) {
    return extractSecretEnvName(unwrapped.expression.expression);
  }

  if (
    ts.isBinaryExpression(unwrapped) &&
    (unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      unwrapped.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
  ) {
    return (
      extractSecretEnvName(unwrapped.left) || extractSecretEnvName(unwrapped.right)
    );
  }

  return null;
}

function checkComments(rel, text, sf, scriptKind, addViolation) {
  const languageVariant =
    scriptKind === ts.ScriptKind.TSX
      ? ts.LanguageVariant.JSX
      : ts.LanguageVariant.Standard;

  const seenPositions = new Set();

  function inspectTriviaSlice(sliceStart, sliceEnd) {
    if (sliceEnd <= sliceStart) return;
    const slice = text.slice(sliceStart, sliceEnd);
    const scanner = ts.createScanner(
      ts.ScriptTarget.Latest,
      false,
      languageVariant,
      slice,
    );

    let prevPos = -1;
    while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) {
      const currentPos = scanner.getTextPos();
      if (currentPos <= prevPos) break;
      prevPos = currentPos;

      const tokenKind = scanner.getToken();
      if (
        tokenKind !== ts.SyntaxKind.SingleLineCommentTrivia &&
        tokenKind !== ts.SyntaxKind.MultiLineCommentTrivia
      ) {
        continue;
      }

      const absStart = sliceStart + scanner.getTokenStart();
      const absEnd = sliceStart + currentPos;
      if (seenPositions.has(absStart)) continue;
      seenPositions.add(absStart);

      const commentText = text.slice(absStart, absEnd).trim();
      const { line, col } = getLineCol(sf, absStart);

      if (/@ts-ignore\b|@ts-expect-error\b/.test(commentText)) {
        addViolation(
          rel,
          line,
          col,
          'no-type-escapes',
          `Prohibida directiva de escape de tipos: ${commentText}`,
        );
      } else if (/^\/\/\s*INVARIANT:\s+\S/.test(commentText)) {
        continue;
      } else if (/^\/\/\/\s*<reference\s/.test(commentText)) {
        continue;
      } else {
        addViolation(
          rel,
          line,
          col,
          'no-comments',
          `Comentario prohibido (solo se permite "// INVARIANT: ..." para invariantes imposibles en tipos): ${commentText.slice(0, 80)}`,
        );
      }
    }
  }

  let prevEnd = 0;

  function walkTokens(node) {
    if (ts.isJSDoc(node)) return;
    const children = node.getChildren(sf);
    if (children.length === 0) {
      if (node.kind === ts.SyntaxKind.SyntaxList) return;
      const tokenStart = node.getStart(sf);
      const tokenEnd = node.getEnd();
      if (tokenStart > prevEnd) {
        inspectTriviaSlice(prevEnd, tokenStart);
      }
      if (tokenEnd > prevEnd) {
        prevEnd = tokenEnd;
      }
      return;
    }
    for (const child of children) {
      walkTokens(child);
    }
  }

  walkTokens(sf);
  if (text.length > prevEnd) {
    inspectTriviaSlice(prevEnd, text.length);
  }
}

function hasExportModifier(node) {
  return Boolean(
    node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword),
  );
}

function isAdminApiRouteFile(rel) {
  return (
    rel.startsWith('src/app/api/admin/') &&
    rel.endsWith('/route.ts') &&
    !isTestFile(rel)
  );
}

const ADMIN_ERROR_JARGON_PATTERNS = [
  { re: /solicitud\s+json\s+inv[aá]lida/i, label: 'Solicitud JSON inválida' },
  { re: /\bjson\b/i, label: 'JSON' },
  { re: /\bcsv\b/i, label: 'CSV' },
  { re: /\bsupabase\b/i, label: 'Supabase' },
  { re: /\bpostgrest\b|\bPGRST\d*\b/i, label: 'PostgREST' },
  { re: /\(owner\)/i, label: '(Owner)' },
  { re: /\bcloud\s+api\b/i, label: 'Cloud API' },
  { re: /\berror\s+http\b/i, label: 'Error HTTP' },
  { re: /\bhttp\s+\d{3}\b/i, label: 'HTTP status' },
  { re: /\bmime\b/i, label: 'MIME' },
  { re: /\bbase64\b/i, label: 'base64' },
  { re: /\boauth\b/i, label: 'OAuth' },
  { re: /\bcsrf\b/i, label: 'CSRF' },
  { re: /\byyyy-mm-dd\b/i, label: 'YYYY-MM-DD' },
  { re: /\bpar[aá]metros?\s+de\b/i, label: 'Parámetros de' },
  { re: /\bworkflow\b/i, label: 'Workflow' },
  { re: /\boutbox\b/i, label: 'Outbox' },
  { re: /\bwa\.me\b/i, label: 'wa.me' },
  { re: /\binactiveDays\b/, label: 'inactiveDays' },
  { re: /\bARCO\b/, label: 'ARCO' },
  { re: /\bno-show\b/i, label: 'no-show' },
  { re: /\bgift\s+card\b/i, label: 'Gift Card' },
  { re: /\bmeta\s+graph\s+api\b/i, label: 'Meta Graph API' },
  { re: /\bWHATSAPP_ACCESS_TOKEN\b/, label: 'WHATSAPP_ACCESS_TOKEN' },
  { re: /\bno\s+autorizado\b/i, label: 'No autorizado' },
  { re: /\bno\s+autenticado\b/i, label: 'No autenticado' },
  { re: /\bpermisos\s+insuficientes\b/i, label: 'Permisos insuficientes' },
];

const LOGGER_CALLEE_NAMES = new Set(['logError', 'logWarn', 'logInfo', 'error', 'warn', 'info']);

function isLoggerCallExpression(node) {
  if (!ts.isCallExpression(node)) return false;
  const callee = unwrapExpression(node.expression);
  if (ts.isIdentifier(callee) && LOGGER_CALLEE_NAMES.has(callee.text)) return true;
  if (ts.isPropertyAccessExpression(callee) && LOGGER_CALLEE_NAMES.has(callee.name.text)) {
    return true;
  }
  return false;
}

function checkAdminHumanErrors(rel, sf, addViolation) {
  function inspectErrorText(node, text) {
    for (const { re, label } of ADMIN_ERROR_JARGON_PATTERNS) {
      if (re.test(text)) {
        const { line, col } = getLineCol(sf, node.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'admin-human-errors',
          `Mensaje de error técnico o jerga ("${label}") prohibido en API admin. Usa español natural y accionable o ADMIN_ERROR_MESSAGES / formatAdminValidationError.`,
        );
        return;
      }
    }
  }

  function inspectErrorExpr(expr) {
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      inspectErrorText(expr, expr.text);
      return;
    }
    if (ts.isTemplateExpression(expr)) {
      const staticText =
        expr.head.text + expr.templateSpans.map((s) => ` ${s.literal.text}`).join('');
      inspectErrorText(expr, staticText);
      for (const span of expr.templateSpans) {
        inspectErrorExpr(span.expression);
      }
      return;
    }
    ts.forEachChild(expr, inspectErrorExpr);
  }

  function visit(node, inLogger) {
    const nextInLogger = inLogger || isLoggerCallExpression(node);

    if (ts.isPropertyAccessExpression(node) && node.name.text === 'message') {
      const target = unwrapExpression(node.expression);
      if (ts.isElementAccessExpression(target)) {
        const listExpr = unwrapExpression(target.expression);
        if (ts.isPropertyAccessExpression(listExpr) && listExpr.name.text === 'issues') {
          const { line, col } = getLineCol(sf, node.getStart(sf));
          addViolation(
            rel,
            line,
            col,
            'admin-human-errors',
            'Prohibido exponer .issues[0]?.message crudo de Zod en API admin. Usa formatAdminValidationError(err, fallback) de @/lib/http/admin-errors.',
          );
        }
      }
    }

    if (ts.isPropertyAssignment(node)) {
      const propName = getPropertyNameText(node.name);
      if (propName === 'error' && !nextInLogger) {
        inspectErrorExpr(node.initializer);
      }
    }

    if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (ts.isIdentifier(callee) && callee.text === 'formatAdminValidationError') {
        for (const arg of node.arguments.slice(1)) {
          inspectErrorExpr(arg);
        }
      }
    }

    ts.forEachChild(node, (child) => visit(child, nextInLogger));
  }

  visit(sf, false);
}

function checkNoRawHttpErrorString(rel, sf, addViolation) {
  function checkText(node, text) {
    if (/\berror\s+http\b/i.test(text)) {
      const { line, col } = getLineCol(sf, node.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'admin-human-errors',
        'Prohibido mostrar "Error HTTP ..." al usuario final. Usa español natural sin códigos numéricos HTTP.',
      );
    }
  }

  function visit(node) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      checkText(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      const staticText =
        node.head.text + node.templateSpans.map((s) => ` ${s.literal.text}`).join('');
      checkText(node, staticText);
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
}

function isClientFetchGuardFile(rel) {
  if (isTestFile(rel)) return false;
  if (rel === 'src/lib/http/client-fetch.ts') return false;
  if (rel.startsWith('src/app/api/')) return false;
  return (
    rel.startsWith('src/app/') ||
    rel.startsWith('src/components/') ||
    rel.startsWith('src/lib/hooks/')
  );
}

function checkAdminApiNoStore(rel, sf, addViolation) {
  const safeHeaderIdentifiers = new Set(['ADMIN_PRIVATE_HEADERS']);

  function isPrivateNoStoreString(value) {
    if (typeof value !== 'string') return false;
    const lower = value.toLowerCase();
    return lower.includes('private') && lower.includes('no-store');
  }

  function isSafeHeadersExpr(expr) {
    if (!expr) return false;
    const node = unwrapExpression(expr);

    if (ts.isIdentifier(node)) {
      return safeHeaderIdentifiers.has(node.text);
    }

    if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (ts.isIdentifier(callee) && callee.text === 'withAdminPrivateHeaders') {
        return true;
      }
      const method = getCalleeMethodName(callee);
      if (method === 'withAdminPrivateHeaders') {
        return true;
      }
    }

    if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (ts.isSpreadAssignment(prop) && isSafeHeadersExpr(prop.expression)) {
          return true;
        }
        if (ts.isPropertyAssignment(prop)) {
          const propName = getPropertyNameText(prop.name);
          if (propName && propName.toLowerCase() === 'cache-control') {
            const val = getStringLiteralValue(prop.initializer);
            if (isPrivateNoStoreString(val)) {
              return true;
            }
          }
        }
      }
    }

    return false;
  }

  function collectSafeAliases(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (isSafeHeadersExpr(node.initializer)) {
        safeHeaderIdentifiers.add(node.name.text);
      }
    }
    ts.forEachChild(node, collectSafeAliases);
  }

  collectSafeAliases(sf);

  function hasSafeHeadersInInit(initExpr) {
    if (!initExpr) return false;
    const init = unwrapExpression(initExpr);
    if (!ts.isObjectLiteralExpression(init)) return false;
    for (const prop of init.properties) {
      if (ts.isPropertyAssignment(prop)) {
        const propName = getPropertyNameText(prop.name);
        if (propName === 'headers') {
          return isSafeHeadersExpr(prop.initializer);
        }
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        if (prop.name.text === 'headers') {
          return safeHeaderIdentifiers.has('headers');
        }
      }
    }
    return false;
  }

  function visitResponses(node) {
    if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      const method = getCalleeMethodName(callee);
      if (
        method === 'json' &&
        (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))
      ) {
        const receiver = unwrapExpression(callee.expression);
        if (
          ts.isIdentifier(receiver) &&
          (receiver.text === 'NextResponse' || receiver.text === 'Response')
        ) {
          if (!hasSafeHeadersInInit(node.arguments[1])) {
            const { line, col } = getLineCol(sf, node.getStart(sf));
            addViolation(
              rel,
              line,
              col,
              'admin-api-no-store',
              `Toda respuesta en ${rel} debe incluir headers: ADMIN_PRIVATE_HEADERS (Cache-Control: private, no-store y Vary: Cookie).`,
            );
          }
        }
      }
    } else if (ts.isNewExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (
        ts.isIdentifier(callee) &&
        (callee.text === 'NextResponse' || callee.text === 'Response')
      ) {
        const initArg = node.arguments?.[1];
        if (!hasSafeHeadersInInit(initArg)) {
          const { line, col } = getLineCol(sf, node.getStart(sf));
          addViolation(
            rel,
            line,
            col,
            'admin-api-no-store',
            `Toda respuesta en ${rel} debe incluir headers: ADMIN_PRIVATE_HEADERS / withAdminPrivateHeaders(...) (Cache-Control: private, no-store).`,
          );
        }
      }
    }

    ts.forEachChild(node, visitResponses);
  }

  visitResponses(sf);
}

function checkAdminAuthRequired(rel, sf, addViolation) {
  const localFunctions = new Map();
  const exportedHandlers = [];

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      localFunctions.set(stmt.name.text, stmt);
      if (hasExportModifier(stmt) && HTTP_HANDLER_NAMES.has(stmt.name.text)) {
        exportedHandlers.push({ name: stmt.name.text, node: stmt });
      }
    } else if (ts.isVariableStatement(stmt)) {
      const exported = hasExportModifier(stmt);
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        localFunctions.set(decl.name.text, decl.initializer);
        if (exported && HTTP_HANDLER_NAMES.has(decl.name.text)) {
          exportedHandlers.push({ name: decl.name.text, node: decl.initializer });
        }
      }
    }
  }

  function callsRequireAdmin(rootNode, visited = new Set()) {
    let found = false;

    function scan(node) {
      if (found) return;
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        if (
          (ts.isIdentifier(expr) && expr.text === 'requireAdmin') ||
          (ts.isPropertyAccessExpression(expr) && expr.name.text === 'requireAdmin')
        ) {
          found = true;
          return;
        }
        if (ts.isIdentifier(expr) && localFunctions.has(expr.text) && !visited.has(expr.text)) {
          visited.add(expr.text);
          if (callsRequireAdmin(localFunctions.get(expr.text), visited)) {
            found = true;
            return;
          }
        }
      } else if (
        node === rootNode &&
        ts.isIdentifier(node) &&
        localFunctions.has(node.text) &&
        !visited.has(node.text)
      ) {
        visited.add(node.text);
        if (callsRequireAdmin(localFunctions.get(node.text), visited)) {
          found = true;
          return;
        }
      }
      ts.forEachChild(node, scan);
    }

    scan(rootNode);
    return found;
  }

  if (exportedHandlers.length === 0) {
    if (!callsRequireAdmin(sf)) {
      addViolation(
        rel,
        1,
        1,
        'admin-auth-required',
        `Toda ruta admin (${rel}) debe invocar requireAdmin().`,
      );
    }
    return;
  }

  for (const handler of exportedHandlers) {
    if (!callsRequireAdmin(handler.node)) {
      const { line, col } = getLineCol(sf, handler.node.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'admin-auth-required',
        `El handler admin ${handler.name} en ${rel} debe invocar requireAdmin().`,
      );
    }
  }
}

function hasUseClientDirective(sf) {
  for (const stmt of sf.statements) {
    if (ts.isExpressionStatement(stmt) && ts.isStringLiteral(stmt.expression)) {
      if (stmt.expression.text === 'use client') return true;
      continue;
    }
    break;
  }
  return false;
}

function isHooksModuleSpecifier(rel, specifier) {
  if (specifier === '@/lib/hooks' || specifier.startsWith('@/lib/hooks/')) {
    return true;
  }
  if (!specifier.startsWith('.')) return false;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), specifier));
  return resolved === 'src/lib/hooks' || resolved.startsWith('src/lib/hooks/');
}

function hasRuntimeImportClause(importClause) {
  if (!importClause) return true;
  if (importClause.isTypeOnly) return false;
  if (importClause.name) return true;
  if (!importClause.namedBindings) return true;
  if (ts.isNamespaceImport(importClause.namedBindings)) return true;
  return importClause.namedBindings.elements.some((el) => !el.isTypeOnly);
}

function hasRuntimeExportClause(stmt) {
  if (stmt.isTypeOnly) return false;
  if (!stmt.exportClause) return true;
  if (ts.isNamespaceExport(stmt.exportClause)) return true;
  return stmt.exportClause.elements.some((el) => !el.isTypeOnly);
}

function checkNoServerImportClientHooks(rel, sf, addViolation) {
  const isTarget =
    rel.startsWith('src/app/') ||
    (rel.startsWith('src/lib/') && !rel.startsWith('src/lib/hooks/'));
  if (!isTarget || hasUseClientDirective(sf)) return;

  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      isHooksModuleSpecifier(rel, stmt.moduleSpecifier.text) &&
      hasRuntimeImportClause(stmt.importClause)
    ) {
      const { line, col } = getLineCol(sf, stmt.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'no-server-import-client-hooks',
        `Archivo sin 'use client' (${rel}) no puede importar runtime desde ${stmt.moduleSpecifier.text}; extrae helpers/tipos puros fuera de src/lib/hooks/.`,
      );
    }

    if (
      ts.isExportDeclaration(stmt) &&
      stmt.moduleSpecifier &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      isHooksModuleSpecifier(rel, stmt.moduleSpecifier.text) &&
      hasRuntimeExportClause(stmt)
    ) {
      const { line, col } = getLineCol(sf, stmt.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'no-server-import-client-hooks',
        `Archivo sin 'use client' (${rel}) no puede re-exportar runtime desde ${stmt.moduleSpecifier.text}; extrae helpers/tipos puros fuera de src/lib/hooks/.`,
      );
    }
  }
}

function checkSnapshotMutation(rel, sf, addViolation) {
  const scopes = [new Map()];

  function currentScope() {
    return scopes[scopes.length - 1];
  }

  function getTaint(name) {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      if (scopes[i].has(name)) {
        return scopes[i].get(name);
      }
    }
    return 'clean';
  }

  function isGetSnapshotCall(expr) {
    let current = unwrapExpression(expr);
    if (ts.isAwaitExpression(current)) {
      current = unwrapExpression(current.expression);
    }
    if (!ts.isCallExpression(current)) return false;
    const callee = current.expression;
    return (
      (ts.isIdentifier(callee) && callee.text === 'getSnapshot') ||
      (ts.isPropertyAccessExpression(callee) && callee.name.text === 'getSnapshot')
    );
  }

  function classifyExpression(expr) {
    const unwrapped = unwrapExpression(expr);

    if (isGetSnapshotCall(unwrapped)) {
      return 'ref';
    }

    if (ts.isIdentifier(unwrapped)) {
      return getTaint(unwrapped.text);
    }

    if (ts.isPropertyAccessExpression(unwrapped)) {
      return classifyExpression(unwrapped.expression) === 'ref' ? 'ref' : 'clean';
    }

    if (ts.isElementAccessExpression(unwrapped)) {
      const baseTaint = classifyExpression(unwrapped.expression);
      return baseTaint === 'ref' || baseTaint === 'elem' ? 'ref' : 'clean';
    }

    if (ts.isCallExpression(unwrapped)) {
      const method = getCalleeMethodName(unwrapped.expression);
      if (
        method &&
        (ts.isPropertyAccessExpression(unwrapped.expression) ||
          ts.isElementAccessExpression(unwrapped.expression))
      ) {
        const receiverTaint = classifyExpression(unwrapped.expression.expression);
        if (receiverTaint === 'ref' || receiverTaint === 'elem') {
          if (SNAPSHOT_SHALLOW_COPY_METHODS.has(method)) {
            return 'elem';
          }
          if (SNAPSHOT_ELEMENT_ACCESS_METHODS.has(method)) {
            return 'ref';
          }
        }
      }
    }

    if (ts.isArrayLiteralExpression(unwrapped)) {
      for (const el of unwrapped.elements) {
        if (ts.isSpreadElement(el)) {
          const spreadTaint = classifyExpression(el.expression);
          if (spreadTaint === 'ref' || spreadTaint === 'elem') {
            return 'elem';
          }
        }
      }
    }

    return 'clean';
  }

  function bindPattern(nameNode, taint, scope) {
    if (ts.isIdentifier(nameNode)) {
      scope.set(nameNode.text, taint);
    } else if (ts.isObjectBindingPattern(nameNode)) {
      for (const el of nameNode.elements) {
        bindPattern(el.name, taint, scope);
      }
    } else if (ts.isArrayBindingPattern(nameNode)) {
      for (const el of nameNode.elements) {
        if (ts.isBindingElement(el)) {
          bindPattern(el.name, taint === 'elem' ? 'ref' : taint, scope);
        }
      }
    }
  }

  function walk(node, preBoundScope = null) {
    if (ts.isVariableDeclaration(node)) {
      if (node.initializer) {
        walk(node.initializer);
      }
      const taint = node.initializer ? classifyExpression(node.initializer) : 'clean';
      bindPattern(node.name, taint, currentScope());
      return;
    }

    if (ts.isForOfStatement(node)) {
      walk(node.expression);
      const exprTaint = classifyExpression(node.expression);
      const itemTaint = exprTaint === 'ref' || exprTaint === 'elem' ? 'ref' : 'clean';
      const loopScope = new Map();
      if (ts.isVariableDeclarationList(node.initializer)) {
        const decl = node.initializer.declarations[0];
        if (decl) {
          bindPattern(decl.name, itemTaint, loopScope);
        }
      }
      scopes.push(loopScope);
      walk(node.statement);
      scopes.pop();
      return;
    }

    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node)
    ) {
      const fnScope = preBoundScope ?? new Map();
      for (const param of node.parameters) {
        if (!preBoundScope) {
          bindPattern(param.name, 'clean', fnScope);
        }
      }
      scopes.push(fnScope);
      if (node.body) {
        walk(node.body);
      }
      scopes.pop();
      return;
    }

    if (ts.isBlock(node)) {
      scopes.push(new Map());
      for (const stmt of node.statements) {
        walk(stmt);
      }
      scopes.pop();
      return;
    }

    if (
      ts.isBinaryExpression(node) &&
      ASSIGNMENT_OPERATORS.has(node.operatorToken.kind)
    ) {
      const left = unwrapExpression(node.left);
      if (
        (ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left)) &&
        classifyExpression(left.expression) === 'ref'
      ) {
        const { line, col } = getLineCol(sf, left.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'no-snapshot-mutation',
          'Prohibido mutar propiedades sobre datos obtenidos de getSnapshot(). Realiza las mutaciones dentro de withWriteLock() o trabaja sobre una copia.',
        );
      }
    }

    if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      const operand = unwrapExpression(node.operand);
      if (
        (ts.isPropertyAccessExpression(operand) ||
          ts.isElementAccessExpression(operand)) &&
        classifyExpression(operand.expression) === 'ref'
      ) {
        const { line, col } = getLineCol(sf, operand.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'no-snapshot-mutation',
          'Prohibido mutar propiedades sobre datos obtenidos de getSnapshot().',
        );
      }
    }

    if (ts.isDeleteExpression(node)) {
      const target = unwrapExpression(node.expression);
      if (
        (ts.isPropertyAccessExpression(target) ||
          ts.isElementAccessExpression(target)) &&
        classifyExpression(target.expression) === 'ref'
      ) {
        const { line, col } = getLineCol(sf, node.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'no-snapshot-mutation',
          'Prohibido eliminar propiedades sobre datos obtenidos de getSnapshot().',
        );
      }
    }

    if (ts.isCallExpression(node)) {
      const method = getCalleeMethodName(node.expression);
      if (
        method &&
        (ts.isPropertyAccessExpression(node.expression) ||
          ts.isElementAccessExpression(node.expression))
      ) {
        const receiver = node.expression.expression;
        const receiverTaint = classifyExpression(receiver);

        if (
          SNAPSHOT_MUTATING_ARRAY_METHODS.has(method) &&
          receiverTaint === 'ref'
        ) {
          const { line, col } = getLineCol(sf, node.expression.getStart(sf));
          addViolation(
            rel,
            line,
            col,
            'no-snapshot-mutation',
            `Prohibido invocar ".${method}()" sobre datos obtenidos de getSnapshot(). Usa métodos inmutables o withWriteLock().`,
          );
        }

        if (
          method === 'assign' &&
          ts.isIdentifier(receiver) &&
          receiver.text === 'Object' &&
          node.arguments[0] &&
          classifyExpression(node.arguments[0]) === 'ref'
        ) {
          const { line, col } = getLineCol(sf, node.getStart(sf));
          addViolation(
            rel,
            line,
            col,
            'no-snapshot-mutation',
            'Prohibido invocar Object.assign() mutando un objeto obtenido de getSnapshot().',
          );
        }

        if (
          SNAPSHOT_CALLBACK_METHODS.has(method) &&
          (receiverTaint === 'ref' || receiverTaint === 'elem') &&
          node.arguments[0] &&
          (ts.isArrowFunction(node.arguments[0]) ||
            ts.isFunctionExpression(node.arguments[0]))
        ) {
          walk(node.expression);
          const callback = node.arguments[0];
          const cbScope = new Map();
          for (let i = 0; i < callback.parameters.length; i += 1) {
            bindPattern(
              callback.parameters[i].name,
              i === 0 ? 'ref' : 'clean',
              cbScope,
            );
          }
          walk(callback, cbScope);
          for (let i = 1; i < node.arguments.length; i += 1) {
            walk(node.arguments[i]);
          }
          return;
        }
      }
    }

    ts.forEachChild(node, (child) => walk(child));
  }

  walk(sf);
}

function isHtmlTemplateExpression(node) {
  let staticText = node.head.text;
  for (const span of node.templateSpans) {
    staticText += span.literal.text;
  }
  return (
    HTML_CLOSING_TAG_RE.test(staticText) ||
    HTML_SELF_CLOSING_TAG_RE.test(staticText) ||
    HTML_KNOWN_OPEN_TAG_RE.test(staticText)
  );
}

function checkRawHtmlInterpolation(rel, sf, addViolation) {
  const localFns = new Map();
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      localFns.set(stmt.name.text, stmt);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) ||
            ts.isFunctionExpression(decl.initializer))
        ) {
          localFns.set(decl.name.text, decl.initializer);
        }
      }
    }
  }

  const scopes = [new Map()];

  function currentScope() {
    return scopes[scopes.length - 1];
  }

  function isSafeIdentifier(name) {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      if (scopes[i].has(name)) {
        return scopes[i].get(name) === 'safe';
      }
    }
    return false;
  }

  function isFnReturningSafeHtml(fnNode, visitedFns) {
    if (!fnNode.body) return false;
    if (!ts.isBlock(fnNode.body)) {
      return isSafeExpr(fnNode.body, visitedFns);
    }

    const fnScope = new Map();
    for (const param of fnNode.parameters) {
      if (ts.isIdentifier(param.name)) {
        fnScope.set(param.name.text, 'unsafe');
      }
    }
    scopes.push(fnScope);

    const returns = [];
    function collect(node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const safe = node.initializer ? isSafeExpr(node.initializer, visitedFns) : false;
        fnScope.set(node.name.text, safe ? 'safe' : 'unsafe');
        return;
      }
      if (
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node)
      ) {
        return;
      }
      if (ts.isReturnStatement(node)) {
        returns.push(node.expression ?? null);
        return;
      }
      ts.forEachChild(node, collect);
    }
    for (const stmt of fnNode.body.statements) {
      collect(stmt);
    }

    const allSafe =
      returns.length > 0 &&
      returns.every((ret) => ret !== null && isSafeExpr(ret, visitedFns));

    scopes.pop();
    return allSafe;
  }

  function isSafeExpr(expr, visitedFns = new Set()) {
    const unwrapped = unwrapExpression(expr);

    if (
      ts.isNumericLiteral(unwrapped) ||
      ts.isBigIntLiteral(unwrapped) ||
      ts.isStringLiteral(unwrapped) ||
      ts.isNoSubstitutionTemplateLiteral(unwrapped) ||
      unwrapped.kind === ts.SyntaxKind.TrueKeyword ||
      unwrapped.kind === ts.SyntaxKind.FalseKeyword ||
      unwrapped.kind === ts.SyntaxKind.NullKeyword
    ) {
      return true;
    }

    if (ts.isIdentifier(unwrapped)) {
      return isSafeIdentifier(unwrapped.text);
    }

    if (ts.isPrefixUnaryExpression(unwrapped)) {
      return isSafeExpr(unwrapped.operand, visitedFns);
    }

    if (ts.isConditionalExpression(unwrapped)) {
      return (
        isSafeExpr(unwrapped.whenTrue, visitedFns) &&
        isSafeExpr(unwrapped.whenFalse, visitedFns)
      );
    }

    if (ts.isBinaryExpression(unwrapped)) {
      const op = unwrapped.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
        return isSafeExpr(unwrapped.right, visitedFns);
      }
      if (
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken ||
        op === ts.SyntaxKind.PlusToken ||
        op === ts.SyntaxKind.MinusToken ||
        op === ts.SyntaxKind.AsteriskToken ||
        op === ts.SyntaxKind.SlashToken ||
        op === ts.SyntaxKind.PercentToken ||
        op === ts.SyntaxKind.AsteriskAsteriskToken
      ) {
        return (
          isSafeExpr(unwrapped.left, visitedFns) &&
          isSafeExpr(unwrapped.right, visitedFns)
        );
      }
      return false;
    }

    if (ts.isTemplateExpression(unwrapped)) {
      return unwrapped.templateSpans.every((span) =>
        isSafeExpr(span.expression, visitedFns),
      );
    }

    if (ts.isCallExpression(unwrapped)) {
      const callee = unwrapped.expression;

      if (ts.isIdentifier(callee)) {
        if (callee.text === 'escapeHtml' || SAFE_HTML_FORMAT_CALLEES.has(callee.text)) {
          return true;
        }
        if (localFns.has(callee.text) && !visitedFns.has(callee.text)) {
          const nextVisited = new Set(visitedFns);
          nextVisited.add(callee.text);
          return isFnReturningSafeHtml(localFns.get(callee.text), nextVisited);
        }
        return false;
      }

      const method = getCalleeMethodName(callee);
      if (
        method &&
        (ts.isPropertyAccessExpression(callee) ||
          ts.isElementAccessExpression(callee))
      ) {
        const receiver = callee.expression;

        if (method === 'escapeHtml') {
          return true;
        }
        if (ts.isIdentifier(receiver) && receiver.text === 'Math') {
          return true;
        }
        if (SAFE_HTML_NUMERIC_METHODS.has(method)) {
          return true;
        }
        if (SAFE_HTML_STRING_METHODS.has(method)) {
          if (!isSafeExpr(receiver, visitedFns)) return false;
          if (
            (method === 'replace' || method === 'replaceAll') &&
            unwrapped.arguments[1]
          ) {
            return isSafeExpr(unwrapped.arguments[1], visitedFns);
          }
          return true;
        }
        if (method === 'join') {
          const sepSafe =
            unwrapped.arguments.length === 0 ||
            isSafeExpr(unwrapped.arguments[0], visitedFns);
          if (!sepSafe) return false;
          const recv = unwrapExpression(receiver);
          if (ts.isCallExpression(recv) && getCalleeMethodName(recv.expression) === 'map') {
            const cb = recv.arguments[0] ? unwrapExpression(recv.arguments[0]) : null;
            if (!cb) return false;
            if (ts.isIdentifier(cb) && cb.text === 'escapeHtml') return true;
            if (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) {
              return isFnReturningSafeHtml(cb, visitedFns);
            }
          }
          return isSafeExpr(receiver, visitedFns);
        }
      }
    }

    return false;
  }

  function walk(node) {
    if (ts.isVariableDeclaration(node)) {
      if (node.initializer) {
        walk(node.initializer);
      }
      if (ts.isIdentifier(node.name)) {
        const safe = node.initializer ? isSafeExpr(node.initializer) : false;
        currentScope().set(node.name.text, safe ? 'safe' : 'unsafe');
      }
      return;
    }

    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node)
    ) {
      const fnScope = new Map();
      for (const param of node.parameters) {
        if (ts.isIdentifier(param.name)) {
          fnScope.set(param.name.text, 'unsafe');
        }
      }
      scopes.push(fnScope);
      if (node.body) {
        walk(node.body);
      }
      scopes.pop();
      return;
    }

    if (ts.isBlock(node)) {
      scopes.push(new Map());
      for (const stmt of node.statements) {
        walk(stmt);
      }
      scopes.pop();
      return;
    }

    if (ts.isTemplateExpression(node) && isHtmlTemplateExpression(node)) {
      for (const span of node.templateSpans) {
        if (!isSafeExpr(span.expression)) {
          const { line, col } = getLineCol(sf, span.expression.getStart(sf));
          addViolation(
            rel,
            line,
            col,
            'no-raw-html-interpolation',
            'Interpolación HTML sin escapar en notificaciones. Envuelve los valores dinámicos con escapeHtml(...).',
          );
        }
      }
    }

    ts.forEachChild(node, walk);
  }

  walk(sf);
}

function checkSensitiveAdminSecretsInApi(rel, sf, addViolation) {
  const scopes = [new Map()];

  const TAINT_PRIORITY = {
    clean: 0,
    snapshot: 1,
    'settings-container': 2,
    'raw-settings': 3,
    'raw-calendar': 3,
    secret: 4,
  };

  function currentScope() {
    return scopes[scopes.length - 1];
  }

  function getTaint(name) {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      if (scopes[i].has(name)) {
        return scopes[i].get(name);
      }
    }
    return 'clean';
  }

  function mergeTaint(a, b) {
    return TAINT_PRIORITY[b] > TAINT_PRIORITY[a] ? b : a;
  }

  function unwrapAwait(expr) {
    let current = unwrapExpression(expr);
    while (ts.isAwaitExpression(current)) {
      current = unwrapExpression(current.expression);
    }
    return current;
  }

  function isJsonResponseCall(node) {
    if (!ts.isCallExpression(node)) return false;
    const callee = unwrapExpression(node.expression);
    const method = getCalleeMethodName(callee);
    if (method !== 'json') return false;
    if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) {
      return false;
    }
    const receiver = unwrapExpression(callee.expression);
    return (
      ts.isIdentifier(receiver) &&
      (receiver.text === 'NextResponse' || receiver.text === 'Response')
    );
  }

  function isSanitizerCall(expr) {
    const node = unwrapAwait(expr);
    if (!ts.isCallExpression(node)) return false;
    const callee = unwrapExpression(node.expression);
    if (ts.isIdentifier(callee)) {
      return ADMIN_SECRET_SANITIZER_CALLEES.has(callee.text);
    }
    const method = getCalleeMethodName(callee);
    return Boolean(method && ADMIN_SECRET_SANITIZER_CALLEES.has(method));
  }

  function isSanitizerCallback(expr) {
    const node = unwrapExpression(expr);
    if (ts.isIdentifier(node)) {
      return ADMIN_SECRET_SANITIZER_CALLEES.has(node.text);
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      if (!ts.isBlock(node.body)) {
        return isSanitizerCall(node.body);
      }
      const returns = [];
      function collectReturns(inner) {
        if (
          ts.isFunctionDeclaration(inner) ||
          ts.isFunctionExpression(inner) ||
          ts.isArrowFunction(inner)
        ) {
          return;
        }
        if (ts.isReturnStatement(inner)) {
          returns.push(inner.expression ?? null);
          return;
        }
        ts.forEachChild(inner, collectReturns);
      }
      for (const stmt of node.body.statements) {
        collectReturns(stmt);
      }
      return returns.length > 0 && returns.every((ret) => ret !== null && isSanitizerCall(ret));
    }
    return false;
  }

  function classifyExpr(expr) {
    const node = unwrapAwait(expr);

    if (ts.isIdentifier(node)) {
      if (SENSITIVE_ADMIN_SECRET_FIELDS.has(node.text)) {
        return 'secret';
      }
      return getTaint(node.text);
    }

    if (ts.isPropertyAccessExpression(node)) {
      const prop = node.name.text;
      if (SENSITIVE_ADMIN_SECRET_FIELDS.has(prop)) {
        return 'secret';
      }
      const base = classifyExpr(node.expression);
      if (base === 'snapshot') {
        if (prop === 'settings') return 'raw-settings';
        if (prop === 'calendarConnections') return 'raw-calendar';
        return 'clean';
      }
      if (base === 'settings-container' && prop === 'settings') {
        return 'raw-settings';
      }
      return 'clean';
    }

    if (ts.isElementAccessExpression(node)) {
      const key = node.argumentExpression
        ? getStringLiteralValue(node.argumentExpression)
        : null;
      if (key && SENSITIVE_ADMIN_SECRET_FIELDS.has(key)) {
        return 'secret';
      }
      const base = classifyExpr(node.expression);
      if (base === 'raw-calendar') return 'raw-calendar';
      if (base === 'snapshot') {
        if (key === 'settings') return 'raw-settings';
        if (key === 'calendarConnections') return 'raw-calendar';
      }
      if (base === 'settings-container' && key === 'settings') {
        return 'raw-settings';
      }
      return 'clean';
    }

    if (ts.isCallExpression(node)) {
      if (isSanitizerCall(node)) {
        return 'clean';
      }
      const callee = unwrapExpression(node.expression);
      if (ts.isIdentifier(callee)) {
        if (callee.text === 'getSnapshot') return 'snapshot';
        if (RAW_SETTINGS_PRODUCERS.has(callee.text)) return 'raw-settings';
        if (RAW_CALENDAR_PRODUCERS.has(callee.text)) return 'raw-calendar';
        if (RAW_SETTINGS_CONTAINER_PRODUCERS.has(callee.text)) {
          return 'settings-container';
        }
        if (callee.text === 'scopeByStaff' && node.arguments[0]) {
          const argTaint = classifyExpr(node.arguments[0]);
          if (argTaint === 'raw-calendar' || argTaint === 'secret') {
            return argTaint;
          }
        }
        return 'clean';
      }
      const method = getCalleeMethodName(callee);
      if (
        method &&
        (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))
      ) {
        if (method === 'getSnapshot') return 'snapshot';
        if (RAW_SETTINGS_PRODUCERS.has(method)) return 'raw-settings';
        if (RAW_CALENDAR_PRODUCERS.has(method)) return 'raw-calendar';
        if (RAW_SETTINGS_CONTAINER_PRODUCERS.has(method)) {
          return 'settings-container';
        }
        const recvTaint = classifyExpr(callee.expression);
        if (method === 'map') {
          if (node.arguments[0] && isSanitizerCallback(node.arguments[0])) {
            return 'clean';
          }
          if (recvTaint === 'raw-calendar' || recvTaint === 'secret') {
            return recvTaint;
          }
          return 'clean';
        }
        if (
          SNAPSHOT_SHALLOW_COPY_METHODS.has(method) ||
          SNAPSHOT_ELEMENT_ACCESS_METHODS.has(method)
        ) {
          if (
            recvTaint === 'raw-calendar' ||
            recvTaint === 'raw-settings' ||
            recvTaint === 'secret'
          ) {
            return recvTaint;
          }
        }
      }
      return 'clean';
    }

    if (ts.isConditionalExpression(node)) {
      return mergeTaint(classifyExpr(node.whenTrue), classifyExpr(node.whenFalse));
    }

    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    ) {
      return mergeTaint(classifyExpr(node.left), classifyExpr(node.right));
    }

    if (ts.isObjectLiteralExpression(node)) {
      let taint = 'clean';
      for (const prop of node.properties) {
        if (ts.isSpreadAssignment(prop)) {
          taint = mergeTaint(taint, classifyExpr(prop.expression));
        } else if (ts.isPropertyAssignment(prop)) {
          const propName = getPropertyNameText(prop.name);
          if (propName && SENSITIVE_ADMIN_SECRET_FIELDS.has(propName)) {
            return 'secret';
          }
          const valTaint = classifyExpr(prop.initializer);
          if (propName === 'settings' && valTaint === 'clean' && taint === 'settings-container') {
            taint = 'clean';
          } else {
            taint = mergeTaint(taint, valTaint);
          }
        } else if (ts.isShorthandPropertyAssignment(prop)) {
          const propName = prop.name.text;
          if (SENSITIVE_ADMIN_SECRET_FIELDS.has(propName)) {
            return 'secret';
          }
          const valTaint = classifyExpr(prop.name);
          if (propName === 'settings' && valTaint === 'clean' && taint === 'settings-container') {
            taint = 'clean';
          } else {
            taint = mergeTaint(taint, valTaint);
          }
        }
      }
      return taint;
    }

    if (ts.isArrayLiteralExpression(node)) {
      let taint = 'clean';
      for (const el of node.elements) {
        taint = mergeTaint(
          taint,
          classifyExpr(ts.isSpreadElement(el) ? el.expression : el),
        );
      }
      return taint;
    }

    return 'clean';
  }

  function bindPattern(nameNode, taint, scope) {
    if (ts.isIdentifier(nameNode)) {
      scope.set(nameNode.text, taint);
    } else if (ts.isObjectBindingPattern(nameNode)) {
      for (const el of nameNode.elements) {
        if (el.dotDotDotToken) {
          bindPattern(el.name, taint, scope);
          continue;
        }
        const propName = el.propertyName
          ? getPropertyNameText(el.propertyName)
          : ts.isIdentifier(el.name)
            ? el.name.text
            : null;
        if (propName && SENSITIVE_ADMIN_SECRET_FIELDS.has(propName)) {
          bindPattern(el.name, 'secret', scope);
        } else if (taint === 'snapshot') {
          if (propName === 'settings') {
            bindPattern(el.name, 'raw-settings', scope);
          } else if (propName === 'calendarConnections') {
            bindPattern(el.name, 'raw-calendar', scope);
          } else {
            bindPattern(el.name, 'clean', scope);
          }
        } else if (taint === 'settings-container' && propName === 'settings') {
          bindPattern(el.name, 'raw-settings', scope);
        } else {
          bindPattern(el.name, 'clean', scope);
        }
      }
    } else if (ts.isArrayBindingPattern(nameNode)) {
      for (const el of nameNode.elements) {
        if (ts.isBindingElement(el)) {
          bindPattern(
            el.name,
            taint === 'raw-calendar' || taint === 'secret' ? taint : 'clean',
            scope,
          );
        }
      }
    }
  }

  function reportSecretTaint(node, taint, detail) {
    const { line, col } = getLineCol(sf, node.getStart(sf));
    if (taint === 'raw-settings' || taint === 'settings-container' || taint === 'snapshot') {
      addViolation(
        rel,
        line,
        col,
        'no-sensitive-admin-secrets-in-api',
        `Prohibido devolver SalonSettings sin sanitizar en NextResponse.json() (${detail}). Usa toAdminSettingsDTO(...) o toPublicSettingsDTO(...) para omitir ownerPinHash.`,
      );
    } else if (taint === 'raw-calendar') {
      addViolation(
        rel,
        line,
        col,
        'no-sensitive-admin-secrets-in-api',
        `Prohibido devolver CalendarConnection sin sanitizar en NextResponse.json() (${detail}). Usa toAdminCalendarConnectionDTO(...) para omitir accessTokenEncrypted/refreshTokenEncrypted.`,
      );
    } else {
      addViolation(
        rel,
        line,
        col,
        'no-sensitive-admin-secrets-in-api',
        `Campo secreto sensible prohibido en NextResponse.json() (${detail}). Nunca devuelvas ownerPinHash, accessTokenEncrypted ni refreshTokenEncrypted.`,
      );
    }
  }

  function inspectJsonPayload(expr) {
    const node = unwrapAwait(expr);

    if (ts.isObjectLiteralExpression(node)) {
      const hasCleanSettingsOverrideAfter = (startIndex) => {
        for (let j = startIndex + 1; j < node.properties.length; j += 1) {
          const later = node.properties[j];
          if (ts.isPropertyAssignment(later) && getPropertyNameText(later.name) === 'settings') {
            return classifyExpr(later.initializer) === 'clean';
          }
          if (ts.isShorthandPropertyAssignment(later) && later.name.text === 'settings') {
            return classifyExpr(later.name) === 'clean';
          }
        }
        return false;
      };

      for (let i = 0; i < node.properties.length; i += 1) {
        const prop = node.properties[i];
        if (ts.isSpreadAssignment(prop)) {
          const spreadTaint = classifyExpr(prop.expression);
          if (spreadTaint === 'settings-container' && hasCleanSettingsOverrideAfter(i)) {
            continue;
          }
          if (spreadTaint !== 'clean') {
            reportSecretTaint(prop.expression, spreadTaint, prop.expression.getText(sf));
          }
        } else if (ts.isPropertyAssignment(prop)) {
          const propName = getPropertyNameText(prop.name);
          if (propName && SENSITIVE_ADMIN_SECRET_FIELDS.has(propName)) {
            reportSecretTaint(prop.name, 'secret', propName);
            continue;
          }
          inspectJsonPayload(prop.initializer);
        } else if (ts.isShorthandPropertyAssignment(prop)) {
          const propName = prop.name.text;
          if (SENSITIVE_ADMIN_SECRET_FIELDS.has(propName)) {
            reportSecretTaint(prop.name, 'secret', propName);
            continue;
          }
          const valTaint = classifyExpr(prop.name);
          if (valTaint !== 'clean') {
            reportSecretTaint(prop.name, valTaint, propName);
          }
        }
      }
      return;
    }

    if (ts.isArrayLiteralExpression(node)) {
      for (const el of node.elements) {
        inspectJsonPayload(ts.isSpreadElement(el) ? el.expression : el);
      }
      return;
    }

    if (ts.isConditionalExpression(node)) {
      inspectJsonPayload(node.whenTrue);
      inspectJsonPayload(node.whenFalse);
      return;
    }

    const taint = classifyExpr(node);
    if (taint !== 'clean') {
      reportSecretTaint(node, taint, node.getText(sf));
    }
  }

  function walk(node) {
    if (ts.isVariableDeclaration(node)) {
      if (node.initializer) {
        walk(node.initializer);
      }
      const taint = node.initializer ? classifyExpr(node.initializer) : 'clean';
      bindPattern(node.name, taint, currentScope());
      return;
    }

    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node)
    ) {
      const fnScope = new Map();
      for (const param of node.parameters) {
        bindPattern(param.name, 'clean', fnScope);
      }
      scopes.push(fnScope);
      if (node.body) {
        walk(node.body);
      }
      scopes.pop();
      return;
    }

    if (ts.isBlock(node)) {
      scopes.push(new Map());
      for (const stmt of node.statements) {
        walk(stmt);
      }
      scopes.pop();
      return;
    }

    if (isJsonResponseCall(node) && node.arguments[0]) {
      inspectJsonPayload(node.arguments[0]);
    }

    ts.forEachChild(node, walk);
  }

  walk(sf);
}

export const FILE_SIZE_LIMIT = 800;

export const FILE_SIZE_BASELINE = Object.freeze({
  'src/components/BookingWidget.tsx': 862,
});

function checkFileSize(rel, text, testFile, addViolation) {
  if (testFile) return;
  if (!rel.startsWith('src/app/') && !rel.startsWith('src/components/')) return;
  const lineCount = text.split('\n').length;
  const baseline = FILE_SIZE_BASELINE[rel];
  const limit = baseline ?? FILE_SIZE_LIMIT;
  if (lineCount <= limit) return;
  addViolation(
    rel,
    lineCount,
    1,
    'file-size',
    baseline
      ? `Este archivo ya era grande (${baseline} líneas) y creció a ${lineCount}. Extrae una sección a su propio componente o hook en vez de agregar más aquí.`
      : `Archivo con ${lineCount} líneas (máximo ${FILE_SIZE_LIMIT}). Divide por sección siguiendo el patrón de components/admin/*.`,
  );
}

export function checkSourceText(rawRel, text) {
  const rel = toPosix(rawRel);
  const full = path.resolve(ROOT, rel);
  const scriptKind = rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(full, text, ts.ScriptTarget.Latest, true, scriptKind);

  const violations = [];
  function addViolation(fileRel, line, col, rule, message) {
    violations.push({ rel: fileRel, line, col, rule, message });
  }

  checkComments(rel, text, sf, scriptKind, addViolation);

  const mojibakeMatch = /Ã[\u0080-¿¡-¿]|Â[¡-¿·]|�/.exec(text);
  if (mojibakeMatch) {
    const { line, col } = getLineCol(sf, mojibakeMatch.index);
    addViolation(
      rel,
      line,
      col,
      'no-mojibake',
      'Texto con acentos dañados (UTF-8 leído como Windows-1252). Reescribe el archivo en UTF-8 sin BOM.',
    );
  }

  const testFile = isTestFile(rel);
  checkFileSize(rel, text, testFile, addViolation);
  const usesFormDialogInFile = /<FormDialog(?:Launcher)?[\s>]/.test(text);
  const productUi = isProductUiFile(rel);
  const checkAstryx = productUi && !isAstryxBoundaryExempt(rel);
  const pureDomain = isPureDomainFile(rel);
  const inComponents = rel.startsWith('src/components/');
  const inLib = rel.startsWith('src/lib/');
  const isClockFile = rel === 'src/lib/clock.ts';
  const isPublicUiDtoBoundary = isPublicUiDtoBoundaryFile(rel);
  const isPublicBookingsRoute = rel === 'src/app/api/bookings/route.ts';
  const isBookingContractsFile = rel === 'src/lib/contracts/bookings.ts';
  const isNotificationsFile =
    rel === 'src/lib/integrations/notifications.ts' ||
    rel === 'src/lib/integrations/notifications-email.ts';
  const isSeoNoLocalhost = isSeoNoLocalhostFile(rel);
  const isApiRoute = rel.startsWith('src/app/api/') && !testFile;
  const hasCsvContentType = !testFile && text.toLowerCase().includes('text/csv');
  const checkWorkerCachePromises =
    !testFile &&
    (rel.startsWith('src/lib/public/') ||
      rel.startsWith('src/lib/auth/') ||
      rel.startsWith('src/lib/security/'));
  const checkShallowHistoryNullState =
    !testFile &&
    (rel === 'src/lib/hooks/useShallowUrlSync.ts' ||
      rel.startsWith('src/app/') ||
      rel.startsWith('src/components/'));

  if (isAdminRouteRequiringAuth(rel)) {
    checkAdminAuthRequired(rel, sf, addViolation);
  }

  if (isPublicApiRouteRequiringGuard(rel)) {
    checkPublicApiRouteGuard(rel, sf, addViolation);
  }

  if (isAdminApiRouteFile(rel)) {
    checkAdminApiNoStore(rel, sf, addViolation);
    checkAdminHumanErrors(rel, sf, addViolation);
  }

  if (
    !testFile &&
    (rel.startsWith('src/lib/http/') || rel.startsWith('src/lib/hooks/'))
  ) {
    checkNoRawHttpErrorString(rel, sf, addViolation);
  }

  if (isApiRoute) {
    checkSensitiveAdminSecretsInApi(rel, sf, addViolation);
  }

  const checkClientFetch = isClientFetchGuardFile(rel);

  if (rel === 'src/app/admin/layout.tsx') {
    checkAdminFontsNoPreload(rel, sf, addViolation);
  }

  if (!testFile) {
    checkSnapshotMutation(rel, sf, addViolation);
    checkNoServerImportClientHooks(rel, sf, addViolation);
  }

  if (rel.startsWith('src/app/') && !testFile) {
    for (const stmt of sf.statements) {
      if (
        ts.isImportDeclaration(stmt) &&
        ts.isStringLiteral(stmt.moduleSpecifier) &&
        stmt.moduleSpecifier.text === '@/lib/repositories/db' &&
        stmt.importClause?.namedBindings &&
        ts.isNamedImports(stmt.importClause.namedBindings)
      ) {
        for (const el of stmt.importClause.namedBindings.elements) {
          const importedName = el.propertyName?.text ?? el.name.text;
          if (importedName === 'getSnapshot') {
            const { line, col } = getLineCol(sf, el.getStart(sf));
            addViolation(
              rel,
              line,
              col,
              'no-sync-snapshot-in-app',
              'Prohibido importar getSnapshot() síncrono en src/app/**. Usa "await getRepository().getSnapshot()" para garantizar persistencia en Supabase/Workers.',
            );
          }
        }
      }
    }
  }

  if (isNotificationsFile) {
    checkRawHtmlInterpolation(rel, sf, addViolation);
  }

  function visit(node) {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      const { line, col } = getLineCol(sf, node.getStart(sf));
      addViolation(rel, line, col, 'no-type-escapes', 'Uso prohibido del tipo "any".');
    }

    if (
      ts.isAsExpression(node) &&
      ts.isAsExpression(node.expression) &&
      node.expression.type.kind === ts.SyntaxKind.UnknownKeyword
    ) {
      const { line, col } = getLineCol(sf, node.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'no-type-escapes',
        'Doble cast prohibido ("as unknown as"). Usa tipos explícitos o type guards.',
      );
    }

    if (
      (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
      ts.isTypeReferenceNode(node.type) &&
      getEntityNameRightmostText(node.type.typeName) === 'DemoDatabase'
    ) {
      const { line, col } = getLineCol(sf, node.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'no-unsafe-db-cast',
        'Prohibido castear sin validar con "as DemoDatabase". Usa parseDemoDatabase(...) con Zod.',
      );
    }

    if (inLib && !isClockFile && !testFile && ts.isCallExpression(node)) {
      const method = getCalleeMethodName(node.expression);
      if (
        method === 'random' &&
        (ts.isPropertyAccessExpression(node.expression) ||
          ts.isElementAccessExpression(node.expression)) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'Math'
      ) {
        const { line, col } = getLineCol(sf, node.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'no-direct-math-random',
          'Prohibido usar Math.random() en src/lib/**. Usa crypto.randomUUID() o un Clock inyectado.',
        );
      }
    }

    if (!testFile) {
      if (
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node)
      ) {
        if (DEMO_BYPASS_HEADER_RE.test(node.text)) {
          const { line, col } = getLineCol(sf, node.getStart(sf));
          addViolation(
            rel,
            line,
            col,
            'no-demo-bypass-headers',
            `Header de bypass demo prohibido ("${node.text}"). Las rutas deben validar firmas o sesiones reales.`,
          );
        }
      }
    }

    if (
      !testFile &&
      rel !== 'src/lib/admin-links.ts' &&
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)) &&
      RAW_ADMIN_LINK_RE.test(node.text)
    ) {
      const { line, col } = getLineCol(sf, node.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'no-raw-admin-links',
        `Enlace admin con query params hardcodeado ("${node.text.trim().slice(0, 80)}"). Usa los builders tipados de @/lib/admin-links (agendaHref, cajaHref, clientasHref, whatsappHref, horariosHref, etc.).`,
      );
    }

    if (
      isSeoNoLocalhost &&
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)) &&
      LOCALHOST_URL_RE.test(node.text)
    ) {
      const { line, col } = getLineCol(sf, node.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'no-localhost-in-seo',
        `Prohibida URL literal de localhost ("${node.text}") en metadatos/SEO (${rel}). Usa getSiteOrigin() o getSiteMetadataBase() de @/lib/seo/site-url.`,
      );
    }

    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    ) {
      const secretEnvName = extractSecretEnvName(node.left);
      const fallbackValue = getStringLiteralValue(node.right);
      if (secretEnvName && fallbackValue !== null && fallbackValue.length > 0) {
        const { line, col } = getLineCol(sf, node.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'no-secret-fallbacks',
          `Prohibido usar un valor por defecto literal para el secreto "process.env.${secretEnvName}". Falla cerrado si falta el secreto.`,
        );
      }
    }

    if (isPublicUiDtoBoundary) {
      if (ts.isIdentifier(node) && INTERNAL_DTO_FIELDS.has(node.text)) {
        const { line, col } = getLineCol(sf, node.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'no-internal-dto-in-public-ui',
          `Campo interno "${node.text}" prohibido en UI pública (${rel}). Usa PublicStaffDTO / PublicSettingsDTO.`,
        );
      } else if (
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
        INTERNAL_DTO_FIELDS.has(node.text)
      ) {
        const { line, col } = getLineCol(sf, node.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'no-internal-dto-in-public-ui',
          `Campo interno "${node.text}" prohibido en UI pública (${rel}). Usa PublicStaffDTO / PublicSettingsDTO.`,
        );
      }
    }

    if (
      isBookingContractsFile &&
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'PublicCreateBookingSchema' &&
      node.initializer
    ) {
      function scanPublicContract(inner) {
        if (ts.isCallExpression(inner)) {
          const method = getCalleeMethodName(inner.expression);
          const firstArg = inner.arguments[0] ? unwrapExpression(inner.arguments[0]) : null;
          if (
            method &&
            ZOD_OBJECT_METHODS.has(method) &&
            firstArg &&
            ts.isObjectLiteralExpression(firstArg)
          ) {
            for (const prop of firstArg.properties) {
              if (
                ts.isPropertyAssignment(prop) ||
                ts.isShorthandPropertyAssignment(prop) ||
                ts.isMethodDeclaration(prop)
              ) {
                const propName = getPropertyNameText(prop.name);
                if (propName && PRIVILEGED_PUBLIC_BOOKING_FIELDS.has(propName)) {
                  const { line, col } = getLineCol(sf, prop.name.getStart(sf));
                  addViolation(
                    rel,
                    line,
                    col,
                    'no-privileged-public-fields',
                    `Campo privilegiado "${propName}" prohibido en PublicCreateBookingSchema.`,
                  );
                }
              }
            }
          }
        }
        ts.forEachChild(inner, scanPublicContract);
      }
      scanPublicContract(node.initializer);
    }

    if (isPublicBookingsRoute && ts.isCallExpression(node)) {
      const method = getCalleeMethodName(node.expression);
      const firstArg = node.arguments[0] ? unwrapExpression(node.arguments[0]) : null;
      if (
        method &&
        ZOD_OBJECT_METHODS.has(method) &&
        firstArg &&
        ts.isObjectLiteralExpression(firstArg)
      ) {
        for (const prop of firstArg.properties) {
          if (
            ts.isPropertyAssignment(prop) ||
            ts.isShorthandPropertyAssignment(prop) ||
            ts.isMethodDeclaration(prop)
          ) {
            const propName = getPropertyNameText(prop.name);
            if (propName && PRIVILEGED_PUBLIC_BOOKING_FIELDS.has(propName)) {
              const { line, col } = getLineCol(sf, prop.name.getStart(sf));
              addViolation(
                rel,
                line,
                col,
                'no-privileged-public-fields',
                `Campo privilegiado "${propName}" prohibido en el esquema Zod del endpoint público de reservas.`,
              );
            }
          }
        }
      }
    }

    if (productUi && !testFile && ts.isCallExpression(node)) {
      const method = getCalleeMethodName(node.expression);
      if (method && INPLACE_ARRAY_METHODS.has(method)) {
        const { line, col } = getLineCol(sf, node.expression.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'no-inplace-array-mutation',
          `Prohibido mutar arreglos en su lugar con ".${method}()" en ${rel}. Usa alternativas inmutables (toSorted, toReversed, toSpliced).`,
        );
      }
    }

    if (hasCsvContentType && ts.isCallExpression(node)) {
      const method = getCalleeMethodName(node.expression);
      if (method === 'join') {
        const isRawCommaJoin =
          node.arguments.length === 0 ||
          (node.arguments.length === 1 &&
            getStringLiteralValue(node.arguments[0]) === ',');
        if (isRawCommaJoin) {
          const { line, col } = getLineCol(sf, node.expression.getStart(sf));
          addViolation(
            rel,
            line,
            col,
            'no-raw-csv-join',
            'Prohibido construir CSV con ".join(\',\')" crudo. Usa un serializador RFC 4180 con protección contra inyección de fórmulas.',
          );
        }
      }
    }

    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      const { line, col } = getLineCol(sf, node.moduleSpecifier.getStart(sf));
      const resolvedRel = resolveImportToRel(full, spec);

      if (
        productUi &&
        spec === 'react' &&
        node.importClause?.namedBindings &&
        ts.isNamedImports(node.importClause.namedBindings)
      ) {
        for (const el of node.importClause.namedBindings.elements) {
          if (el.name.text === 'useEffect') {
            addViolation(
              rel,
              line,
              col,
              'no-product-effects',
              'Prohibido importar useEffect en código de producto. Encapsula efectos de infraestructura en src/lib/hooks/.',
            );
          }
        }
      }

      if (pureDomain) {
        const forbiddenPkg = FORBIDDEN_DOMAIN_PACKAGES.some(
          (pkg) =>
            spec === pkg ||
            spec.startsWith(`${pkg}/`) ||
            (pkg.endsWith('/') && spec.startsWith(pkg)),
        );
        if (forbiddenPkg) {
          addViolation(
            rel,
            line,
            col,
            'dependency-graph',
            `El dominio puro (${rel}) no puede importar "${spec}".`,
          );
        }
        if (
          resolvedRel &&
          (resolvedRel.startsWith('src/lib/repositories/') ||
            resolvedRel.startsWith('src/lib/integrations/') ||
            resolvedRel.startsWith('src/lib/auth/'))
        ) {
          addViolation(
            rel,
            line,
            col,
            'dependency-graph',
            `El dominio puro (${rel}) no puede importar "${spec}" (${resolvedRel}).`,
          );
        }
      }

      if (inComponents && resolvedRel) {
        if (
          resolvedRel.startsWith('src/lib/repositories/') ||
          resolvedRel.startsWith('src/lib/integrations/') ||
          resolvedRel.startsWith('src/lib/auth/')
        ) {
          addViolation(
            rel,
            line,
            col,
            'dependency-graph',
            `Los componentes UI (${rel}) no pueden importar "${spec}" (${resolvedRel}).`,
          );
        }
      }
    }

    if (checkClientFetch && ts.isCallExpression(node)) {
      const expr = unwrapExpression(node.expression);
      let isBareFetch = false;
      if (ts.isIdentifier(expr) && expr.text === 'fetch') {
        isBareFetch = true;
      } else if (
        ts.isPropertyAccessExpression(expr) &&
        expr.name.text === 'fetch' &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'window' ||
          expr.expression.text === 'globalThis' ||
          expr.expression.text === 'self')
      ) {
        isBareFetch = true;
      } else if (
        ts.isElementAccessExpression(expr) &&
        expr.argumentExpression &&
        getStringLiteralValue(expr.argumentExpression) === 'fetch' &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'window' ||
          expr.expression.text === 'globalThis' ||
          expr.expression.text === 'self')
      ) {
        isBareFetch = true;
      }
      if (isBareFetch) {
        const { line, col } = getLineCol(sf, expr.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'no-bare-client-fetch',
          `Prohibido llamar fetch() directamente en código cliente (${rel}). Usa fetchJsonWithTimeout, fetchBlobWithTimeout o sendBestEffortRequest de @/lib/http/client-fetch.`,
        );
      }
    }

    if (productUi) {
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        let calleeName = null;
        if (ts.isIdentifier(expr)) {
          calleeName = expr.text;
        } else if (ts.isPropertyAccessExpression(expr)) {
          calleeName = expr.name.text;
        }
        if (calleeName === 'useEffect' || calleeName === 'setTimeout') {
          const { line, col } = getLineCol(sf, expr.getStart(sf));
          addViolation(
            rel,
            line,
            col,
            'no-product-effects',
            `Prohibido usar "${calleeName}" en ${rel}. Muévelo a un hook dedicado en src/lib/hooks/ o resuélvelo en render/handlers.`,
          );
        }
      }
    }

    if (
      isAdminUiFile(rel) &&
      !testFile &&
      !ADMIN_FORM_DIALOG_SELF_MANAGED.has(rel) &&
      isRawAdminFormDialog(node)
    ) {
      const { line, col } = getLineCol(sf, node.tagName.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'admin-form-dialog',
        'Formulario en modal con <Dialog purpose="form"> crudo en admin. Usa FormDialog o FormDialogLauncher (@/components/ui/FormDialog): bloquea doble envío, muestra el error dentro del modal, solo cierra si se guardó y limpia el formulario al reabrir.',
      );
    }

    if (
      isAdminUiFile(rel) &&
      !testFile &&
      usesFormDialogInFile &&
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === 'Button' &&
      getJsxStringAttrValue(node.attributes, 'type') === 'submit'
    ) {
      const { line, col } = getLineCol(sf, node.tagName.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'admin-form-dialog-fixed-footer',
        'Botón type="submit" dentro del contenido de un FormDialog. Usa submitFooter={{ formId, submitLabel }} para que Guardar quede fijo y visible sin desplazar (móvil 390×844) y valida al enviar en lugar de desactivar el botón sin explicación.',
      );
    }

    if (
      (isAdminUiFile(rel) || rel.startsWith('src/components/ui/')) &&
      !testFile &&
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) &&
      ADMIN_ENTRANCE_FX_RE.test(node.text)
    ) {
      const { line, col } = getLineCol(sf, node.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'admin-no-entrance-motion',
        `Animación de entrada "${node.text.match(ADMIN_ENTRANCE_FX_RE)[0].trim()}" en /admin. El panel es herramienta de uso diario: páginas, tabs y listas aparecen al instante. Reserva fx-pop/fx-sheet-in para confirmar un cambio de estado.`,
      );
    }

    if (
      !testFile &&
      isPublicNoFullSnapshotRoute(rel) &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'getSnapshot'
    ) {
      const { line, col } = getLineCol(sf, node.expression.name.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'no-public-route-full-snapshot',
        'Ruta pública o de autoservicio no puede llamar .getSnapshot() (dispara 36 lecturas en Supabase y excede el límite de subrequests de Cloudflare Workers). Usa métodos acotados del repositorio (getPublicBootstrap, getBookingByToken, getPublicReviews, getClientPortal*).',
      );
    }

    if (
      !testFile &&
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === 'img'
    ) {
      const loadingVal = getJsxStringAttrValue(node.attributes, 'loading');
      const fetchPriorityVal = getJsxStringAttrValue(node.attributes, 'fetchPriority');
      const aboveFoldSlide = getJsxStringAttrValue(node.attributes, 'data-above-fold-slide');
      if (loadingVal === 'lazy' && fetchPriorityVal === 'low' && aboveFoldSlide !== 'true') {
        const { line, col } = getLineCol(sf, node.tagName.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'no-lazy-low-fetchpriority',
          'No combines loading="lazy" con fetchPriority="low" en imágenes fuera del primer pantallazo (guía modern-web-guidance optimize-image-priority). Omite fetchPriority en imágenes lazy estándar o marca slides ocultos sobre el pliegue con data-above-fold-slide="true".',
        );
      }
    }

    if (checkAstryx) {
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        ts.isIdentifier(node.tagName) &&
        (node.tagName.text === 'div' || node.tagName.text === 'span')
      ) {
        const { line, col } = getLineCol(sf, node.tagName.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'astryx-boundaries',
          `Elemento crudo <${node.tagName.text}> prohibido. Usa componentes de layout/texto de Astryx (VStack, HStack, Grid, Section, Text).`,
        );
      }

      if (
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node)
      ) {
        const val = node.text;
        const { line, col } = getLineCol(sf, node.getStart(sf));
        if (HEX_COLOR_RE.test(val)) {
          addViolation(
            rel,
            line,
            col,
            'astryx-boundaries',
            `Color #hex inline prohibido en UI ("${val}"). Usa tokens de Astryx o presets en src/lib/theme-presets.ts.`,
          );
        }
        if (PX_UNIT_RE.test(val)) {
          addViolation(
            rel,
            line,
            col,
            'astryx-boundaries',
            `Unidad px inline prohibida en UI ("${val}"). Usa props de escala de Astryx, tokens o AspectRatio.`,
          );
        }
      }
    }

    if (
      checkWorkerCachePromises &&
      ts.isTypeReferenceNode(node) &&
      getEntityNameRightmostText(node.typeName) === 'Promise' &&
      isDirectPromiseCachePropertyType(node)
    ) {
      const { line, col } = getLineCol(sf, node.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'no-worker-cross-request-promise-cache',
        'Prohibido almacenar Promise en estructuras/interfaces de caché compartidas en Cloudflare Workers (provoca errores I/O entre requests). Cachea solo valores ya resueltos.',
      );
    }

    if (
      checkShallowHistoryNullState &&
      ts.isCallExpression(node) &&
      isHistoryStateCall(node.expression)
    ) {
      const firstArg = node.arguments[0] ? unwrapExpression(node.arguments[0]) : null;
      if (!firstArg || firstArg.kind !== ts.SyntaxKind.NullKeyword) {
        const { line, col } = getLineCol(sf, node.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'shallow-history-null-state',
          'window.history.pushState/replaceState debe pasar null como primer argumento para que Next.js App Router sincronice useSearchParams().',
        );
      }
    }

    if (isApiRoute && ts.isVoidExpression(node)) {
      const { line, col } = getLineCol(sf, node.getStart(sf));
      addViolation(
        rel,
        line,
        col,
        'no-floating-void-in-api',
        'Prohibido usar "void ..." en src/app/api/** (Cloudflare Workers cancela promesas flotantes al devolver Response). Usa runPostCommitSideEffects(...) o await.',
      );
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);

  if (rel === 'src/proxy.ts') {
    const hasApiAdminMatcher = /['"`]\/api\/admin\/:path\*['"`]/.test(text);
    const callsCsrfCheck = /\bassertSameOriginAdminRequest\s*\(/.test(text);
    if (!hasApiAdminMatcher || !callsCsrfCheck) {
      violations.push({
        rel,
        line: 1,
        col: 1,
        rule: 'admin-proxy-csrf-guard',
        message:
          'src/proxy.ts debe incluir "/api/admin/:path*" en config.matcher y validar mutaciones con assertSameOriginAdminRequest.',
      });
    }
  }

  return violations;
}

const SCROLL_DRIVEN_PROP_RE =
  /^(?:animation-timeline|animation-range(?:-start|-end)?|view-timeline(?:-name|-axis|-inset)?|scroll-timeline(?:-name|-axis)?|timeline-scope)$/i;
const SCROLL_DRIVEN_RESET_VALUE_RE = /^\s*(?:auto|none|normal)\s*(?:!important)?\s*$/i;
const SCROLL_DRIVEN_FN_RE = /(?:^|[\s,(])(?:view|scroll)\(/i;
const HOVER_GUARD_RE = /\(\s*hover\s*:\s*hover\s*\)/i;
const HIDDEN_START_RE =/^(?:opacity\s*:\s*0(?:\.0+)?\s*(?:!important)?|visibility\s*:\s*hidden\b.*)$/i;

function collectCssDeclarations(text) {
  const declarations = [];
  const stack = [];
  let buffer = '';
  let bufferStart = 0;
  let quote = null;
  let i = 0;

  function lineAt(offset) {
    let line = 1;
    for (let k = 0; k < offset && k < text.length; k++) {
      if (text[k] === '\n') line++;
    }
    return line;
  }

  function flushDeclaration() {
    const leading = buffer.length - buffer.trimStart().length;
    const decl = buffer.trim();
    const match = /^([a-z-]+)\s*:([\s\S]*)$/i.exec(decl);
    if (match && stack.length > 0) {
      declarations.push({
        prop: match[1].toLowerCase(),
        value: match[2].trim(),
        decl,
        selector: stack[stack.length - 1],
        ancestors: stack.slice(0, -1),
        line: lineAt(bufferStart + leading),
      });
    }
    buffer = '';
  }

  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      buffer += ch;
      if (ch === '\\') {
        buffer += text[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      if (buffer.trim() === '') bufferStart = i;
      buffer += ch;
      i++;
      continue;
    }
    if (ch === '{') {
      stack.push(buffer.trim().replace(/\s+/g, ' '));
      buffer = '';
      bufferStart = i + 1;
    } else if (ch === '}') {
      flushDeclaration();
      stack.pop();
      bufferStart = i + 1;
    } else if (ch === ';') {
      flushDeclaration();
      bufferStart = i + 1;
    } else {
      if (buffer === '') bufferStart = i;
      buffer += ch;
    }
    i++;
  }
  return declarations;
}

function isInsideKeyframes(ancestors) {
  return ancestors.some((prelude) => /^@(?:-webkit-)?keyframes\b/i.test(prelude));
}

function isScrollDrivenGuarded(ancestors) {
  const hasSupports = ancestors.some(
    (prelude) => /^@supports\b/i.test(prelude) && /animation-timeline/i.test(prelude),
  );
  const hasMotionOk = ancestors.some(
    (prelude) =>
      /^@media\b/i.test(prelude) && /prefers-reduced-motion\s*:\s*no-preference/i.test(prelude),
  );
  return hasSupports && hasMotionOk;
}

function isScrollDrivenDeclaration(prop, value) {
  if (SCROLL_DRIVEN_PROP_RE.test(prop)) return !SCROLL_DRIVEN_RESET_VALUE_RE.test(value);
  return /^animation/i.test(prop) && SCROLL_DRIVEN_FN_RE.test(value);
}

export function checkCssText(rawRel, text) {
  const rel = toPosix(rawRel);
  const violations = [];
  const declarations = collectCssDeclarations(text).filter((d) => !isInsideKeyframes(d.ancestors));
  const scrollDrivenSelectors = new Set();

  for (const d of declarations) {
    if (!isScrollDrivenDeclaration(d.prop, d.value)) continue;
    const allAncestors = [...d.ancestors, d.selector];
    if (isScrollDrivenGuarded(allAncestors)) {
      for (const part of d.selector.split(',')) scrollDrivenSelectors.add(part.trim());
      continue;
    }
    violations.push({
      rel,
      line: d.line,
      col: 1,
      rule: 'css-scroll-driven-unguarded',
      message:
        `"${d.decl}" usa scroll-driven animations fuera de @media (prefers-reduced-motion: no-preference) + @supports (animation-timeline: …). En Safari/Firefox el contenido quedaría oculto o sin animar; muévelo dentro de ambos bloques.`,
    });
  }

  for (const d of declarations) {
    if (!HIDDEN_START_RE.test(`${d.prop}: ${d.value}`)) continue;
    if (isScrollDrivenGuarded([...d.ancestors, d.selector])) continue;
    const target = d.selector.split(',').map((s) => s.trim()).find((s) => scrollDrivenSelectors.has(s));
    if (!target) continue;
    violations.push({
      rel,
      line: d.line,
      col: 1,
      rule: 'css-scroll-driven-hidden-start',
      message:
        `"${target}" se revela con animation-timeline pero declara "${d.decl}" fuera del bloque @supports. Sin soporte quedaría invisible; el estado inicial oculto solo puede vivir en el keyframe.`,
    });
  }

  let lastHoverKey = null;
  for (const d of declarations) {
    const key = `${d.ancestors.join(' | ')} > ${d.selector}`;
    if (key === lastHoverKey) continue;
    if (!/:hover\b/i.test(d.selector)) continue;
    if (d.ancestors.some((prelude) => /^@media\b/i.test(prelude) && HOVER_GUARD_RE.test(prelude))) continue;
    lastHoverKey = key;
    violations.push({
      rel,
      line: d.line,
      col: 1,
      rule: 'css-hover-ungated',
      message:
        `"${d.selector}" aplica :hover fuera de @media (hover: hover). En iPhone/Android el estado se queda "pegado" tras un toque; envuelve la regla en @media (hover: hover) y deja :focus-visible/:active fuera.`,
    });
  }

  return violations;
}

export function checkUnusedAdminClasses(cssRel, cssText, sourceTexts) {
  const corpus = sourceTexts.join('\n');
  const dynamicPrefixes = [...corpus.matchAll(/[`'"](ad-[a-z0-9-]*?)\$\{/g)].map((m) => m[1]);
  const seen = new Set();
  const violations = [];
  const lines = cssText.split('\n');
  lines.forEach((line, index) => {
    for (const match of line.matchAll(/\.(ad-[a-zA-Z0-9_-]+)/g)) {
      const cls = match[1];
      if (seen.has(cls)) continue;
      seen.add(cls);
      const usedLiterally = new RegExp(`(^|[^a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`).test(corpus);
      const usedDynamically = dynamicPrefixes.some((prefix) => cls.startsWith(prefix));
      if (usedLiterally || usedDynamically) continue;
      violations.push({
        rel: cssRel,
        line: index + 1,
        col: 1,
        rule: 'css-unused-admin-class',
        message: `".${cls}" está definida en el CSS del admin pero ningún componente la usa. Bórrala (Subtract Before You Add) o úsala en lugar de duplicar estilos.`,
      });
    }
  });
  return violations;
}

function walkCssFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkCssFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      out.push({ full, rel: toPosix(path.relative(ROOT, full)) });
    }
  }
  return out;
}

export function checkUnusedPublicClasses(cssRel, cssText, sourceTexts) {
  const corpus = sourceTexts.join('\n');
  const dynamicPrefixes = [
    ...corpus.matchAll(/[`'"]((?:lk|rb|ck|pt)-[a-z0-9-]*?)\$\{/g),
  ].map((m) => m[1]);
  const seen = new Set();
  const violations = [];
  const lines = cssText.split('\n');
  lines.forEach((line, index) => {
    for (const match of line.matchAll(/\.((?:lk|rb|ck|pt)-[a-zA-Z0-9_-]+)/g)) {
      const cls = match[1];
      if (seen.has(cls)) continue;
      seen.add(cls);
      const usedLiterally = new RegExp(`(^|[^a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`).test(corpus);
      const usedDynamically = dynamicPrefixes.some((prefix) => cls.startsWith(prefix));
      if (usedLiterally || usedDynamically) continue;
      violations.push({
        rel: cssRel,
        line: index + 1,
        col: 1,
        rule: 'css-unused-public-class',
        message: `".${cls}" está definida en CSS público pero ningún componente la usa. Bórrala (Subtract Before You Add) o úsala en lugar de duplicar estilos.`,
      });
    }
  });
  return violations;
}

export function checkAdminFontsNoPreload(rel, sf, addViolation) {
  const fontImports = new Set();
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      stmt.moduleSpecifier.text.startsWith('next/font/') &&
      stmt.importClause
    ) {
      if (stmt.importClause.name) {
        fontImports.add(stmt.importClause.name.text);
      }
      if (stmt.importClause.namedBindings && ts.isNamedImports(stmt.importClause.namedBindings)) {
        for (const el of stmt.importClause.namedBindings.elements) {
          fontImports.add(el.name.text);
        }
      }
    }
  }
  if (fontImports.size === 0) return;

  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && fontImports.has(node.expression.text)) {
      const arg = node.arguments[0];
      let hasPreloadFalse = false;
      if (arg && ts.isObjectLiteralExpression(arg)) {
        for (const prop of arg.properties) {
          if (
            ts.isPropertyAssignment(prop) &&
            getPropertyNameText(prop.name) === 'preload' &&
            prop.initializer.kind === ts.SyntaxKind.FalseKeyword
          ) {
            hasPreloadFalse = true;
          }
        }
      }
      if (!hasPreloadFalse) {
        const { line, col } = getLineCol(sf, node.getStart(sf));
        addViolation(
          rel,
          line,
          col,
          'admin-font-no-preload',
          `La fuente "${node.expression.text}" en src/app/admin/layout.tsx debe declarar preload: false para no inyectar <link rel="preload"> en rutas públicas.`,
        );
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
}

export function checkPublicEdgeHeaders(headersText) {
  const rel = 'public/_headers';
  const violations = [];
  if (typeof headersText !== 'string' || headersText.trim().length === 0) {
    violations.push({
      rel,
      line: 1,
      col: 1,
      rule: 'edge-assets-cache-headers',
      message: 'Falta public/_headers para configurar caché inmutable en Cloudflare Workers [assets] y no-store en /sw.js.',
    });
    return violations;
  }

  const sections = new Map();
  let currentPath = null;
  for (const rawLine of headersText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!/^\s/.test(rawLine) && trimmed.startsWith('/')) {
      currentPath = trimmed;
      if (!sections.has(currentPath)) sections.set(currentPath, []);
    } else if (currentPath) {
      sections.get(currentPath).push(trimmed.toLowerCase());
    }
  }

  for (const requiredAsset of ['/_next/static/*', '/landing/*', '/brand/*']) {
    const lines = sections.get(requiredAsset) ?? [];
    const hasImmutable = lines.some((l) => l.startsWith('cache-control:') && l.includes('immutable') && l.includes('31536000'));
    const hasNosniff = lines.some((l) => l.startsWith('x-content-type-options:') && l.includes('nosniff'));
    if (!hasImmutable || !hasNosniff) {
      violations.push({
        rel,
        line: 1,
        col: 1,
        rule: 'edge-assets-cache-headers',
        message: `La regla "${requiredAsset}" en public/_headers debe declarar Cache-Control immutable (max-age=31536000) y X-Content-Type-Options: nosniff.`,
      });
    }
  }

  const swLines = sections.get('/sw.js') ?? [];
  const hasSwNoStore = swLines.some((l) => l.startsWith('cache-control:') && l.includes('no-store'));
  const hasSwAllowed = swLines.some((l) => l.startsWith('service-worker-allowed:') && l.endsWith('/'));
  if (!hasSwNoStore || !hasSwAllowed) {
    violations.push({
      rel,
      line: 1,
      col: 1,
      rule: 'edge-assets-cache-headers',
      message: 'La regla "/sw.js" en public/_headers debe declarar Cache-Control: ... no-store y Service-Worker-Allowed: /.',
    });
  }

  return violations;
}

export function checkServiceWorkerPrivacy(swText) {
  const rel = 'public/sw.js';
  const violations = [];
  if (typeof swText !== 'string' || swText.trim().length === 0) return violations;
  const requiredProtectedPrefixes = ['/admin', '/mis-citas', '/cita/', '/reservar', '/api/'];
  for (const prefix of requiredProtectedPrefixes) {
    if (!swText.includes(`'${prefix}'`) && !swText.includes(`"${prefix}"`)) {
      violations.push({
        rel,
        line: 1,
        col: 1,
        rule: 'sw-private-routes-never-cached',
        message: `public/sw.js debe excluir explícitamente "${prefix}" de cualquier caché de navegador para proteger HTML/datos privados.`,
      });
    }
  }
  return violations;
}

function runCli() {
  const files = walkSourceFiles(SRC_DIR);
  const cssFiles = walkCssFiles(SRC_DIR);
  const allViolations = [];

  for (const { full, rel } of files) {
    const text = fs.readFileSync(full, 'utf-8');
    allViolations.push(...checkSourceText(rel, text));
  }

  for (const { full, rel } of cssFiles) {
    allViolations.push(...checkCssText(rel, fs.readFileSync(full, 'utf-8')));
  }

  const PUBLIC_CSS_FILES = new Set([
    'src/app/globals.css',
    'src/app/landing.css',
    'src/app/booking.css',
    'src/app/cita.css',
    'src/app/portal.css',
  ]);
  const sourceTexts = files.map(({ full }) => fs.readFileSync(full, 'utf-8'));
  for (const { full, rel } of cssFiles) {
    if (rel.startsWith('src/app/admin/')) {
      allViolations.push(...checkUnusedAdminClasses(rel, fs.readFileSync(full, 'utf-8'), sourceTexts));
    } else if (PUBLIC_CSS_FILES.has(rel)) {
      allViolations.push(...checkUnusedPublicClasses(rel, fs.readFileSync(full, 'utf-8'), sourceTexts));
    }
  }

  const headersPath = path.join(ROOT, 'public', '_headers');
  const headersText = fs.existsSync(headersPath) ? fs.readFileSync(headersPath, 'utf-8') : '';
  allViolations.push(...checkPublicEdgeHeaders(headersText));

  const swPath = path.join(ROOT, 'public', 'sw.js');
  if (fs.existsSync(swPath)) {
    allViolations.push(...checkServiceWorkerPrivacy(fs.readFileSync(swPath, 'utf-8')));
  }

  if (allViolations.length > 0) {
    console.error(`\n[guardrails] ${allViolations.length} violación(es) detectada(s):\n`);
    for (const v of allViolations) {
      console.error(`  ${v.rel}:${v.line}:${v.col}  [${v.rule}]  ${v.message}`);
    }
    console.error('');
    process.exit(1);
  }

  console.log(`[guardrails] OK — ${files.length + cssFiles.length} archivos verificados con 0 violaciones.`);
}

const entryPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const selfPath = fileURLToPath(import.meta.url);
const isMain =
  entryPath.length > 0 &&
  (process.platform === 'win32'
    ? entryPath.toLowerCase() === selfPath.toLowerCase()
    : entryPath === selfPath);

if (isMain) {
  runCli();
}
