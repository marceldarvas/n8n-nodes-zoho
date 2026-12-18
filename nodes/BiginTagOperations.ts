// ABOUTME: Bigin Tag resource: list, create, delete, add, remove and get record tags.
// ABOUTME: Tag writes go to API v2 in batches, one attempt each, with per-record results.
import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import type { JsonObject } from 'n8n-workflow';

import {
	biginModuleApiName,
	getBiginBaseUrlForVersion,
	zohoBiginRawRequest,
} from './GenericFunctions';
import type {
	BiginApiVersion,
	BiginRawResponse,
	BiginTagInput,
	BiginTagRecordResult,
} from './types';

/** Max record IDs per add_tags / remove_tags call. */
export const BIGIN_TAG_WRITE_BATCH = 500;
/** Max record IDs per batched read (GET /{module}?ids=...). */
export const BIGIN_TAG_READ_BATCH = 100;

/** Split a comma/newline separated list into trimmed, non-empty, de-duplicated values. */
export function parseList(value: string | string[] | undefined): string[] {
	const raw = Array.isArray(value) ? value : String(value ?? '').split(/[,\n]/);
	const seen = new Set<string>();
	for (const entry of raw) {
		const trimmed = String(entry).trim();
		if (trimmed) seen.add(trimmed);
	}
	return [...seen];
}

/**
 * Read a list parameter that may be a multiOptions array (dropdown) or an
 * expression/string; a missing parameter yields no values.
 */
function readListParam(context: IExecuteFunctions, name: string, itemIndex: number): string[] {
	let value: unknown;
	try {
		value = context.getNodeParameter(name, itemIndex, []);
	} catch {
		return [];
	}
	return parseList(value as string | string[] | undefined);
}

/** Names typed in "Tag Names" followed by tags picked in the "Tags" dropdown, de-duplicated. */
export function readTagNames(context: IExecuteFunctions, itemIndex: number): string[] {
	const typed = parseList(context.getNodeParameter('tagNames', itemIndex, '') as string);
	const picked = readListParam(context, 'tagSelect', itemIndex);
	const seen = new Set(typed.map((n) => n.toLowerCase()));
	const out = [...typed];
	for (const name of picked) {
		if (!seen.has(name.toLowerCase())) {
			seen.add(name.toLowerCase());
			out.push(name);
		}
	}
	return out;
}

export function chunk<T>(items: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}

/** Build `[{name, id?}]` from parallel name / id lists. */
export function buildTagInputs(names: string[], ids: string[]): BiginTagInput[] {
	return names.map((name, index) => (ids[index] ? { name, id: ids[index] } : { name }));
}

/**
 * Turn a Bigin add/remove response into one result per record.
 * Bigin answers with `{ data: [{ code, status, message, details: { id, ... } }] }`
 * (possibly with HTTP 200 or an error status). A body without a `data` array
 * (a call-level error such as INVALID_DATA) is reported once per record ID sent.
 */
export function toRecordResults(
	response: BiginRawResponse,
	sentIds: string[],
): BiginTagRecordResult[] {
	const body = response.body ?? {};
	const rows: any[] = Array.isArray(body.data) ? body.data : [];
	if (rows.length) {
		return rows.map((row, index) => {
			const details = (row.details ?? {}) as Record<string, unknown>;
			return {
				id: (details.id as string | undefined) ?? sentIds[index] ?? null,
				code: row.code ?? null,
				status: row.status ?? null,
				message: row.message ?? null,
				details,
				httpStatus: response.statusCode,
			};
		});
	}
	return sentIds.map((id) => ({
		id,
		code: body.code ?? null,
		status: body.status ?? (response.statusCode >= 400 ? 'error' : null),
		message: body.message ?? null,
		details: (body.details ?? {}) as Record<string, unknown>,
		httpStatus: response.statusCode,
	}));
}

/** Per-id read result. */
export interface BiginRecordTags {
	id: string;
	found: boolean;
	tags: IDataObject[];
	error?: IDataObject;
}

/**
 * Normalise a read response (single or batched) into `BiginRecordTags` rows.
 * A requested id missing from a successful response is `found: false` (record
 * gone); a response carrying an error object is reported as `error`, not as
 * "not found".
 */
export function toRecordTags(response: BiginRawResponse, requestedIds: string[]): BiginRecordTags[] {
	const body = response.body;
	const records: any[] = body && Array.isArray(body.data) ? body.data : [];
	const byId = new Map<string, any>();
	for (const record of records) {
		if (record && record.id !== undefined) byId.set(String(record.id), record);
	}

	const isError = response.statusCode >= 400 && !(records.length > 0);
	return requestedIds.map((id) => {
		const record = byId.get(id);
		if (record) {
			return { id, found: true, tags: (record.Tag ?? []) as IDataObject[] };
		}
		if (isError) {
			return {
				id,
				found: false,
				tags: [],
				error: { httpStatus: response.statusCode, ...(body && typeof body === 'object' ? body : {}) } as IDataObject,
			};
		}
		return { id, found: false, tags: [] };
	});
}


/**
 * Normalise a Delete Tag response. v2 returns `{ tags: [{ code, status, message, details: { id } }] }`;
 * v1 docs show `tags` as a single object. A body without that shape is reported against the sent ID.
 */
export function toDeleteTagResult(response: BiginRawResponse, tagId: string): BiginTagRecordResult {
	const body = (response.body ?? {}) as Record<string, unknown>;
	let row: Record<string, unknown> | undefined;
	if (Array.isArray(body.tags) && body.tags[0] && typeof body.tags[0] === 'object') {
		row = body.tags[0] as Record<string, unknown>;
	} else if (body.tags && typeof body.tags === 'object' && !Array.isArray(body.tags) && ('code' in (body.tags as object) || 'status' in (body.tags as object))) {
		row = body.tags as Record<string, unknown>;
	} else if (Array.isArray(body.data) && body.data[0] && typeof body.data[0] === 'object') {
		row = body.data[0] as Record<string, unknown>;
	}
	if (row) {
		const details = ((row.details ?? {}) as Record<string, unknown>);
		return {
			id: (typeof details.id === 'string' ? details.id : tagId),
			code: (row.code as string | undefined) ?? null,
			status: (row.status as string | undefined) ?? null,
			message: (row.message as string | undefined) ?? null,
			details,
			httpStatus: response.statusCode,
		};
	}
	return {
		id: tagId,
		code: (body.code as string | undefined) ?? null,
		status: (body.status as string | undefined) ?? (response.statusCode >= 400 ? 'error' : null),
		message: (body.message as string | undefined) ?? null,
		details: ((body.details ?? {}) as Record<string, unknown>),
		httpStatus: response.statusCode,
	};
}

export async function handleTagOperations(
	context: IExecuteFunctions,
	operation: string,
	itemIndex: number,
): Promise<IDataObject | IDataObject[]> {
	const credentials = await context.getCredentials('zohoApi');
	const options = context.getNodeParameter('tagOptions', itemIndex, {}) as IDataObject;
	const version = ((options.apiVersion as string) || 'v2') as BiginApiVersion;
	const baseUrl = getBiginBaseUrlForVersion(credentials.accessTokenUrl as string, version);

	const uiModule = context.getNodeParameter('tagModule', itemIndex) as string;
	// v2 calls the deals module "Pipelines"; v1 calls it "Deals".
	const moduleName = version === 'v1' ? biginModuleApiName(uiModule) : uiModule;

	if (operation === 'listTags') {
		const response = await zohoBiginRawRequest.call(context, 'GET', baseUrl, '/settings/tags', {}, { module: moduleName });
		if (response.statusCode >= 400) {
			throw tagApiError(context, response);
		}
		return ((response.body?.tags ?? []) as IDataObject[]).map((tag) => ({ ...tag }));
	}

	if (operation === 'createTags') {
		const names = parseList(context.getNodeParameter('tagNames', itemIndex) as string);
		if (!names.length) {
			throw new NodeOperationError(context.getNode(), 'Provide at least one tag name.', { itemIndex });
		}
		const response = await zohoBiginRawRequest.call(
			context,
			'POST',
			baseUrl,
			'/settings/tags',
			{ tags: names.map((name) => ({ name })) },
			{ module: moduleName },
		);
		const rows: any[] = Array.isArray(response.body?.tags) ? response.body.tags : Array.isArray(response.body?.data) ? response.body.data : [];
		if (rows.length) {
			return rows.map((row, index) => ({
				name: names[index] ?? null,
				code: row.code ?? null,
				status: row.status ?? null,
				message: row.message ?? null,
				details: row.details ?? {},
				httpStatus: response.statusCode,
			}));
		}
		if (response.statusCode >= 400) {
			throw tagApiError(context, response);
		}
		return { httpStatus: response.statusCode, ...(response.body ?? {}) } as IDataObject;
	}

	if (operation === 'addTags' || operation === 'removeTags') {
		const ids = parseList(context.getNodeParameter('recordIds', itemIndex) as string);
		const names = readTagNames(context, itemIndex);
		if (!ids.length) {
			throw new NodeOperationError(context.getNode(), 'Provide at least one record ID.', { itemIndex });
		}
		if (!names.length) {
			throw new NodeOperationError(context.getNode(), 'Provide at least one tag name.', { itemIndex });
		}
		if (version === 'v1') {
			throw new NodeOperationError(
				context.getNode(),
				'Adding and removing tags is only supported on API v2 (v1 add_tags returns an empty HTTP 400). Use API Version v2.',
				{ itemIndex },
			);
		}

		const tagIds = operation === 'addTags' ? parseList(context.getNodeParameter('tagIds', itemIndex, '') as string) : [];
		if (tagIds.length && tagIds.length !== names.length) {
			// IDs pair with names by position; a count mismatch would attach an ID to the wrong name.
			throw new NodeOperationError(
				context.getNode(),
				`Got ${tagIds.length} tag ID(s) for ${names.length} tag names (${names.join(', ')}). Give one ID per name in this order, or leave Tag IDs empty.`,
				{ itemIndex },
			);
		}

		if (operation === 'addTags' && !(context.getNodeParameter('createMissingTags', itemIndex, false) as boolean)) {
			// Bigin's add_tags creates unknown tag names on the fly; refuse before any write.
			const list = await zohoBiginRawRequest.call(context, 'GET', baseUrl, '/settings/tags', {}, { module: moduleName });
			if (list.statusCode >= 400) {
				throw tagApiError(context, list);
			}
			// Bigin matches tag names case-insensitively ("win" resolves to the existing "WIN").
			const known = new Set(((list.body?.tags ?? []) as IDataObject[]).map((tag) => String(tag.name).toLowerCase()));
			const missing = names.filter((name) => !known.has(name.toLowerCase()));
			if (missing.length) {
				throw new NodeOperationError(
					context.getNode(),
					`Tag(s) not found in ${uiModule}: ${missing.join(', ')}. Nothing was written. Create them first (Create Tags) or enable "Create Missing Tags".`,
					{ itemIndex },
				);
			}
		}

		const results: BiginTagRecordResult[] = [];
		for (const batch of chunk(ids, BIGIN_TAG_WRITE_BATCH)) {
			// One attempt per batch: no retry, per-record outcomes returned to the caller.
			let response: BiginRawResponse;
			if (operation === 'addTags') {
				const overWrite = context.getNodeParameter('overWrite', itemIndex, false) as boolean;
				response = await zohoBiginRawRequest.call(
					context,
					'POST',
					baseUrl,
					`/${moduleName}/actions/add_tags`,
					{ ids: batch, tags: buildTagInputs(names, tagIds) } as unknown as IDataObject,
					{ over_write: overWrite },
				);
			} else {
				response = await zohoBiginRawRequest.call(
					context,
					'POST',
					baseUrl,
					`/${moduleName}/actions/remove_tags`,
					// v2 rejects the documented query-only form with MANDATORY_NOT_FOUND $.tags
					// on zohoapis.eu; ids + tags go in the JSON body (same shape as add_tags).
					{ ids: batch, tags: names.map((name) => ({ name })) } as unknown as IDataObject,
				);
			}
			results.push(...toRecordResults(response, batch));
		}
		return results as unknown as IDataObject[];
	}

	if (operation === 'getRecordTags') {
		const ids = parseList(context.getNodeParameter('recordIds', itemIndex) as string);
		if (!ids.length) {
			throw new NodeOperationError(context.getNode(), 'Provide at least one record ID.', { itemIndex });
		}
		const out: BiginRecordTags[] = [];
		if (ids.length === 1) {
			// Single-record read: tells "record not found" apart from other errors.
			const response = await zohoBiginRawRequest.call(
				context,
				'GET',
				baseUrl,
				`/${moduleName}/${ids[0]}`,
				{},
				{ fields: 'id,Tag' },
			);
			out.push(...toRecordTags(response, ids));
		} else {
			for (const batch of chunk(ids, BIGIN_TAG_READ_BATCH)) {
				const response = await zohoBiginRawRequest.call(
					context,
					'GET',
					baseUrl,
					`/${moduleName}`,
					{},
					{ ids: batch.join(','), fields: 'id,Tag' },
				);
				out.push(...toRecordTags(response, batch));
			}
		}
		return out as unknown as IDataObject[];
	}


	if (operation === 'deleteTags') {
		if (version === 'v1') {
			throw new NodeOperationError(
				context.getNode(),
				'Deleting tags is only supported on API v2. Use API Version v2.',
				{ itemIndex },
			);
		}
		const givenIds = [
			...new Set([
				...parseList(context.getNodeParameter('tagIds', itemIndex, '') as string),
				...readListParam(context, 'tagIdSelect', itemIndex),
			]),
		];
		const names = readTagNames(context, itemIndex);
		if (!givenIds.length && !names.length) {
			throw new NodeOperationError(context.getNode(), 'Provide at least one tag ID or tag name.', { itemIndex });
		}

		const results: BiginTagRecordResult[] = [];
		const idsToDelete: string[] = [...givenIds];

		if (names.length) {
			const list = await zohoBiginRawRequest.call(context, 'GET', baseUrl, '/settings/tags', {}, { module: moduleName });
			if (list.statusCode >= 400) {
				throw tagApiError(context, list);
			}
			const byName = new Map<string, string>();
			for (const tag of ((list.body?.tags ?? []) as IDataObject[])) {
				if (tag && tag.name != null && tag.id != null) {
					byName.set(String(tag.name).toLowerCase(), String(tag.id));
				}
			}
			for (const name of names) {
				const resolved = byName.get(name.toLowerCase());
				if (!resolved) {
					results.push({
						id: null,
						code: 'INVALID_DATA',
						status: 'error',
						message: `tags not found: ${name}`,
						details: { name, module: moduleName },
						httpStatus: 0,
					});
					continue;
				}
				if (!idsToDelete.includes(resolved)) {
					idsToDelete.push(resolved);
				}
			}
		}

		// Official v2: DELETE /settings/tags/{tag_id} (no module query). One attempt per id, no retry.
		for (const tagId of idsToDelete) {
			const response = await zohoBiginRawRequest.call(
				context,
				'DELETE',
				baseUrl,
				`/settings/tags/${encodeURIComponent(tagId)}`,
			);
			results.push(toDeleteTagResult(response, tagId));
		}
		return results as unknown as IDataObject[];
	}

	throw new NodeOperationError(context.getNode(), `Unknown tag operation: ${operation}`, { itemIndex });
}

function tagApiError(context: IExecuteFunctions, response: BiginRawResponse): NodeApiError {
	const body = (response.body ?? {}) as IDataObject;
	return new NodeApiError(
		context.getNode(),
		{ message: (body.message as string) || 'Bigin API error', httpCode: String(response.statusCode), ...body } as JsonObject,
		{ message: (body.message as string) || 'Bigin API error', description: JSON.stringify(body) },
	);
}
