import type { FieldFormat, PopupInput } from '@ignaciofagian/gisbuilder-config';
import type { FieldInfo, PopupFieldInfo, PopupInfo } from '../arcgis/types.ts';
import type { MigrationContext } from './context.ts';

const NUMERIC_FIELD_TYPES = new Set([
  'esriFieldTypeDouble',
  'esriFieldTypeSingle',
  'esriFieldTypeInteger',
  'esriFieldTypeSmallInteger',
  'esriFieldTypeBigInteger',
  'esriFieldTypeOID',
]);

/** Maps ArcGIS popup date formats onto Intl styles (closest match). */
function dateFormat(format: string | undefined): Pick<FieldFormat, 'dateStyle' | 'timeStyle'> {
  if (!format) return { dateStyle: 'medium' };
  const withTime = /time|Time/.test(format);
  const dateStyle: FieldFormat['dateStyle'] = /longMonth|dayShortMonthYear|longDate/.test(format)
    ? 'long'
    : /shortDate/.test(format)
      ? 'short'
      : 'medium';
  return { dateStyle, ...(withTime ? { timeStyle: 'short' as const } : {}) };
}

function fieldType(name: string, fields: readonly FieldInfo[] | undefined): 'string' | 'number' | 'date' {
  const type = fields?.find((field) => field.name.toLowerCase() === name.toLowerCase())?.type;
  if (type === 'esriFieldTypeDate' || type === 'esriFieldTypeDateOnly') return 'date';
  if (type && NUMERIC_FIELD_TYPES.has(type)) return 'number';
  return 'string';
}

function aliasOf(name: string, fields: readonly FieldInfo[] | undefined): string | undefined {
  return fields?.find((field) => field.name.toLowerCase() === name.toLowerCase())?.alias;
}

function convertFields(
  fieldInfos: readonly PopupFieldInfo[],
  fields: readonly FieldInfo[] | undefined,
  context: MigrationContext,
  subject: string,
): NonNullable<PopupInput['fields']> {
  const result: NonNullable<PopupInput['fields']> = [];
  let skippedExpressions = 0;
  let skippedRelated = 0;
  for (const info of fieldInfos) {
    if (info.visible === false || !info.fieldName) continue;
    if (info.fieldName.startsWith('relationships/')) {
      skippedRelated += 1;
      continue;
    }
    if (info.fieldName.startsWith('expression/')) {
      skippedExpressions += 1;
      continue;
    }
    const type = fieldType(info.fieldName, fields);
    const format: FieldFormat = {
      ...(info.format?.places !== undefined ? { digits: info.format.places } : {}),
      ...(info.format?.digitSeparator !== undefined ? { grouping: info.format.digitSeparator } : {}),
      ...(type === 'date' ? dateFormat(info.format?.dateFormat) : {}),
    };
    result.push({
      field: info.fieldName,
      label: info.label ?? aliasOf(info.fieldName, fields) ?? info.fieldName,
      type,
      ...(Object.keys(format).length > 0 ? { format } : {}),
    });
  }
  if (skippedRelated > 0) {
    context.report.warn(
      'popup',
      subject,
      `${skippedRelated} field(s) of related tables are not supported and were omitted.`,
    );
  }
  if (skippedExpressions > 0) {
    context.report.warn(
      'popup',
      subject,
      `${skippedExpressions} Arcade expression field(s) are not supported and were omitted.`,
    );
  }
  return result;
}

/** Converts an ArcGIS popupInfo into the viewer popup definition. */
export function convertPopup(
  popupInfo: PopupInfo | undefined,
  fields: readonly FieldInfo[] | undefined,
  context: MigrationContext,
  subject: string,
): PopupInput | undefined {
  if (!popupInfo) return undefined;

  if (/\{expression\//.test(popupInfo.title ?? '') || /\{expression\//.test(popupInfo.description ?? '')) {
    context.report.warn(
      'popup',
      subject,
      'Arcade expressions in popup text are not supported and are shown verbatim.',
    );
  }
  // Newer web maps list the content of the popup in elements.
  const elements = popupInfo.popupElements ?? [];
  const hasElement = (type: string): boolean => elements.some((element) => element.type === type);
  if ((popupInfo.mediaInfos && popupInfo.mediaInfos.length > 0) || hasElement('media')) {
    context.report.unsupported('popup', subject, 'Popup charts and images (media) are not migrated yet.');
  }
  if (popupInfo.showAttachments || hasElement('attachments')) {
    context.report.unsupported('popup', subject, 'Popup attachments are not migrated yet.');
  }

  if (hasElement('expression') || hasElement('relationship')) {
    context.report.unsupported(
      'popup',
      subject,
      'Popup content made with Arcade or from related records is not migrated yet.',
    );
  }

  // Text elements become the description; the fields of every fields element are listed together.
  const textElements = elements.filter((element) => element.type === 'text' && element.text);
  const elementFields = new Map(
    elements
      .filter((element) => element.type === 'fields')
      .flatMap((element) => element.fieldInfos ?? popupInfo.fieldInfos ?? [])
      .map((info) => [info.fieldName, info]),
  );
  const description =
    popupInfo.description || textElements.map((element) => element.text).join('') || undefined;
  const fieldInfos = hasElement('fields') ? [...elementFields.values()] : (popupInfo.fieldInfos ?? []);

  return {
    ...(popupInfo.title ? { title: popupInfo.title } : {}),
    fields: convertFields(fieldInfos, fields, context, subject),
    ...(description ? { description } : {}),
  };
}
