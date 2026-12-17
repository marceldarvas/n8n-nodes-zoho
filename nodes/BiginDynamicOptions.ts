// ABOUTME: Live Bigin dropdowns: pipelines, stages, layouts, tags, accounts and company type.
// ABOUTME: Also prepares deal, contact and account fields (lookups as {id}, Layout from Pipeline) before writes.
import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import {
	getBiginBaseUrlForVersion,
	zohoBiginApiRequest,
	zohoBiginRawRequest,
} from './GenericFunctions';

/**
 * Live (runtime) option lists for the Bigin node: pipelines, stages, layouts,
 * tags, accounts and the company-type picklist. Nothing here hardcodes a
 * pipeline, stage, tag, layout or picklist value; every list is read from the
 * org through the node's zohoApi credential.
 */

type Ctx = ILoadOptionsFunctions | IExecuteFunctions;

/** OAuth scope each dropdown endpoint needs. */
export const BIGIN_DROPDOWN_SCOPES = {
	layouts: 'ZohoBigin.settings.layouts.READ',
	tags: 'ZohoBigin.settings.tags.READ',
	fields: 'ZohoBigin.settings.fields.READ',
	modules: 'ZohoBigin.modules.READ',
} as const;

export const LAYOUTS_ENDPOINT = 'GET /bigin/v2/settings/layouts?module=Pipelines';
export const tagsEndpoint = (moduleName: string): string => `GET /bigin/v2/settings/tags?module=${moduleName}`;
export const fieldsEndpoint = (moduleName: string): string => `GET /bigin/v1/settings/fields?module=${moduleName}`;
export const ACCOUNTS_ENDPOINT = 'GET /bigin/v1/Accounts';

/** Error text of whatever a request threw, including the API's JSON description when present. */
function describeError(error: unknown): string {
	if (error instanceof Error) {
		const description = (error as Error & { description?: unknown }).description;
		return typeof description === 'string' && description && !error.message.includes(description)
			? `${error.message} ${description}`
			: error.message;
	}
	return String(error);
}

/**
 * A dropdown could not be loaded. Names the endpoint and the OAuth scope it
 * needs, and tells the user how to continue without the list.
 */
export function dropdownLoadError(
	ctx: Ctx,
	endpoint: string,
	scope: string,
	error: unknown,
): NodeOperationError {
	if (error instanceof NodeOperationError && error.message.startsWith('Could not load this list')) {
		return error;
	}
	return new NodeOperationError(
		ctx.getNode(),
		`Could not load this list from Bigin: ${endpoint} failed (${describeError(error)}). ` +
			`This endpoint needs the OAuth scope ${scope}. Switch this parameter to expression mode and enter the API value directly.`,
		{
			description: `If the error mentions OAUTH_SCOPE_MISMATCH or invalid scope, the Zoho credential was authorized without ${scope}. Add it to the credential's scope and re-authorize.`,
		},
	);
}

async function withDropdownError<T>(ctx: Ctx, endpoint: string, scope: string, load: () => Promise<T>): Promise<T> {
	try {
		return await load();
	} catch (error) {
		throw dropdownLoadError(ctx, endpoint, scope, error);
	}
}

/** Raw (non-throwing) response with an HTTP error status, turned into an Error. */
function rawStatusError(statusCode: number, body: unknown): Error {
	const data = (body ?? {}) as IDataObject;
	const code = data.code ? `${String(data.code)} ` : '';
	const message = data.message ? String(data.message) : 'no error message';
	return new Error(`HTTP ${statusCode}: ${code}${message}`);
}

/** Accounts per page when listing for the dropdown (Bigin max). */
export const ACCOUNT_PAGE_SIZE = 200;
/** Page cap for the account dropdown (200 x 10 = 2000 companies). */
export const ACCOUNT_MAX_PAGES = 10;

// ---------------------------------------------------------------------------
// Parameter helpers
// ---------------------------------------------------------------------------

/** Read the current (unsaved) value of a node parameter from a loadOptions context. */
export function readCurrentParam(ctx: Ctx, paths: string[]): unknown {
	const fn = (ctx as ILoadOptionsFunctions).getCurrentNodeParameter;
	if (typeof fn !== 'function') return undefined;
	for (const path of paths) {
		try {
			const value = fn.call(ctx, path);
			if (value !== undefined && value !== null && value !== '') return value;
		} catch {
			// try the next path
		}
	}
	return undefined;
}

/** Pick `key` out of a collection value read as an object. */
export function readCollectionValue(ctx: Ctx, collection: string, key: string): unknown {
	const direct = readCurrentParam(ctx, [`${collection}.${key}`, key]);
	if (direct !== undefined) return direct;
	const whole = readCurrentParam(ctx, [collection]);
	if (whole && typeof whole === 'object') {
		const value = (whole as IDataObject)[key];
		if (value !== undefined && value !== null && value !== '') return value;
	}
	return undefined;
}

const asString = (value: unknown): string | undefined =>
	typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;

// ---------------------------------------------------------------------------
// Layouts: pipelines + stages
// ---------------------------------------------------------------------------

export interface PipelineInfo {
	/** Display label shown in the dropdown */
	name: string;
	/** API value written to the Pipeline field (the picklist actual_value) */
	value: string;
	layoutId: string;
	layoutName: string;
	/** Stages valid for this pipeline, from the layout's dependency map */
	stages: INodePropertyOptions[];
}

/** v2 reports status 'active'/'inactive'; v1 reports a number. Only drop explicitly inactive layouts. */
const isActiveLayout = (layout: IDataObject): boolean =>
	typeof layout.status !== 'string' || layout.status === 'active';

const NONE_VALUES = new Set(['-none-', '']);

const picklistOption = (item: IDataObject): INodePropertyOptions => ({
	name: String(item.display_value ?? item.actual_value ?? ''),
	value: String(item.actual_value ?? item.display_value ?? ''),
});

/**
 * Parse `GET settings/layouts?module=<deals>` into pipelines with their stages.
 *
 * The pipeline picklist is the layout field whose values carry dependency
 * `maps`; the dependent field named in the map (normally Stage) lists the
 * stages valid for that pipeline. Field and pipeline names are read from the
 * metadata, not assumed.
 */
export function parsePipelines(layouts: IDataObject[]): PipelineInfo[] {
	const pipelines: PipelineInfo[] = [];
	for (const layout of layouts) {
		if (!isActiveLayout(layout)) continue;
		const sections = (layout.sections ?? []) as IDataObject[];
		for (const section of sections) {
			for (const field of ((section.fields ?? []) as IDataObject[])) {
				const values = (field.pick_list_values ?? []) as IDataObject[];
				const hasMaps = values.some((v) => Array.isArray(v.maps) && (v.maps as unknown[]).length > 0);
				if (!hasMaps) continue;
				for (const value of values) {
					const actual = String(value.actual_value ?? value.display_value ?? '');
					if (NONE_VALUES.has(actual.toLowerCase())) continue;
					const stages: INodePropertyOptions[] = [];
					for (const map of ((value.maps ?? []) as IDataObject[])) {
						for (const stage of ((map.pick_list_values ?? []) as IDataObject[])) {
							stages.push(picklistOption(stage));
						}
					}
					pipelines.push({
						name: String(value.display_value ?? actual),
						value: actual,
						layoutId: String(layout.id ?? ''),
						layoutName: String(layout.name ?? ''),
						stages,
					});
				}
			}
		}
	}
	return pipelines;
}

/** Stage picklist of each layout, used when no pipeline dependency exists. */
export function parseLayoutStages(layouts: IDataObject[], stageFieldName = 'Stage'): INodePropertyOptions[] {
	const seen = new Map<string, INodePropertyOptions>();
	for (const layout of layouts) {
		for (const section of ((layout.sections ?? []) as IDataObject[])) {
			for (const field of ((section.fields ?? []) as IDataObject[])) {
				if (field.api_name !== stageFieldName) continue;
				for (const item of ((field.pick_list_values ?? []) as IDataObject[])) {
					const option = picklistOption(item);
					if (option.value && !seen.has(String(option.value))) seen.set(String(option.value), option);
				}
			}
		}
	}
	return [...seen.values()];
}

const layoutCache = new WeakMap<object, Promise<IDataObject[]>>();

/**
 * Fetch the deal layouts once per execution/context from v2
 * `settings/layouts?module=Pipelines`. Each layout is a Team Pipeline; its
 * `Sub_Pipeline` picklist (the v1 `Pipeline` field) maps each sub-pipeline to
 * its stages. Errors are thrown, never replaced by another source.
 */
export async function fetchDealLayouts(ctx: Ctx): Promise<IDataObject[]> {
	let cached = layoutCache.get(ctx);
	if (!cached) {
		cached = (async () => {
			const credentials = await ctx.getCredentials('zohoApi');
			const baseUrl = getBiginBaseUrlForVersion(credentials.accessTokenUrl as string, 'v2');
			const response = await zohoBiginRawRequest.call(ctx, 'GET', baseUrl, '/settings/layouts', {}, { module: 'Pipelines' });
			if (response.statusCode >= 400) {
				throw rawStatusError(response.statusCode, response.body);
			}
			return (response.body?.layouts ?? []) as IDataObject[];
		})();
		layoutCache.set(ctx, cached);
		cached.catch(() => layoutCache.delete(ctx));
	}
	return cached;
}

/** Layouts for a dropdown: failures become a NodeOperationError naming the endpoint and scope. */
const layoutsForDropdown = async (ctx: Ctx): Promise<IDataObject[]> =>
	withDropdownError(ctx, LAYOUTS_ENDPOINT, BIGIN_DROPDOWN_SCOPES.layouts, async () => fetchDealLayouts(ctx));

export async function loadPipelineOptions(ctx: Ctx): Promise<INodePropertyOptions[]> {
	const layouts = await layoutsForDropdown(ctx);
	const pipelines = parsePipelines(layouts);
	const multipleLayouts = new Set(pipelines.map((p) => p.layoutId)).size > 1;
	const seen = new Set<string>();
	const options: INodePropertyOptions[] = [];
	for (const pipeline of pipelines) {
		if (seen.has(pipeline.value)) continue;
		seen.add(pipeline.value);
		options.push({
			name: pipeline.name,
			value: pipeline.value,
			description: multipleLayouts ? `Layout: ${pipeline.layoutName}` : undefined,
		});
	}
	return options;
}

export async function loadStageOptions(ctx: Ctx): Promise<INodePropertyOptions[]> {
	const layouts = await layoutsForDropdown(ctx);
	const selected = asString(readCollectionValue(ctx, 'additionalFields', 'Pipeline'));
	if (selected) {
		const matches = parsePipelines(layouts).filter(
			(p) => p.value === selected || p.name === selected,
		);
		if (matches.length) {
			const seen = new Set<string>();
			return matches
				.flatMap((p) => p.stages)
				.filter((s) => (seen.has(String(s.value)) ? false : (seen.add(String(s.value)), true)));
		}
	}
	// No (known) pipeline chosen: every stage in the org's layouts.
	const all = parseLayoutStages(layouts);
	if (all.length) return all;
	// Last resort: union of the per-pipeline stage lists.
	const seen = new Set<string>();
	return parsePipelines(layouts)
		.flatMap((p) => p.stages)
		.filter((s) => (seen.has(String(s.value)) ? false : (seen.add(String(s.value)), true)));
}

export async function loadLayoutOptions(ctx: Ctx): Promise<INodePropertyOptions[]> {
	const layouts = await layoutsForDropdown(ctx);
	return layouts
		.filter(isActiveLayout)
		.map((l) => ({ name: String(l.name ?? l.id), value: String(l.id) }));
}

/**
 * Find the layout that contains a pipeline, so a deal can be created from the
 * pipeline alone (Bigin rejects a Pipeline that its Layout does not contain,
 * `MAPPING_MISMATCH`). Returns undefined when none or several layouts match.
 */
export function findLayoutIdForPipeline(layouts: IDataObject[], pipeline: string): string | undefined {
	const pipelines = parsePipelines(layouts);
	const exact = pipelines.filter((p) => p.value === pipeline || p.name === pipeline);
	const matches = exact.length
		? exact
		: pipelines.filter((p) => p.value.toLowerCase() === pipeline.toLowerCase() || p.name.toLowerCase() === pipeline.toLowerCase());
	const ids = [...new Set(matches.map((m) => m.layoutId))];
	return ids.length === 1 ? ids[0] : undefined;
}

/**
 * Prepare deal additional fields for create/upsert: a bare Layout ID becomes
 * `{ id }`, and when only a Pipeline is given its Layout is looked up.
 * Values already in object form are passed through untouched.
 */
export async function prepareDealFields(
	ctx: Ctx,
	fields: IDataObject,
	resolveLayoutFromPipeline: boolean,
): Promise<IDataObject> {
	const out: IDataObject = { ...fields };
	const layout = out.Layout;
	if (typeof layout === 'string' || typeof layout === 'number') {
		const text = String(layout).trim();
		if (text === '') {
			delete out.Layout;
		} else if (text.startsWith('{')) {
			try {
				out.Layout = JSON.parse(text);
			} catch {
				out.Layout = { id: text };
			}
		} else {
			out.Layout = { id: text };
		}
	}
	const pipeline = asString(out.Pipeline);
	if (!out.Layout && pipeline && resolveLayoutFromPipeline) {
		try {
			const id = findLayoutIdForPipeline(await fetchDealLayouts(ctx), pipeline);
			if (id) out.Layout = { id };
		} catch {
			// Best effort: Bigin reports the problem itself if the layout is wrong.
		}
	}
	// Lookup fields typed as a bare ID or as JSON text become `{ id }` objects.
	for (const key of ['Contact_Name', 'Account_Name']) {
		const value = out[key];
		if (typeof value !== 'string') continue;
		const text = value.trim();
		if (/^\d+$/.test(text)) {
			out[key] = { id: text };
		} else if (text.startsWith('{')) {
			try {
				out[key] = JSON.parse(text);
			} catch {
				// leave as typed
			}
		}
	}
	for (const key of Object.keys(out)) {
		if (out[key] === '') delete out[key];
	}
	return out;
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

export interface TagListItem {
	id: string;
	name: string;
}

export async function fetchModuleTags(ctx: Ctx, moduleName: string): Promise<TagListItem[]> {
	const credentials = await ctx.getCredentials('zohoApi');
	const baseUrl = getBiginBaseUrlForVersion(credentials.accessTokenUrl as string, 'v2');
	const response = await zohoBiginRawRequest.call(ctx, 'GET', baseUrl, '/settings/tags', {}, { module: moduleName });
	if (response.statusCode >= 400) {
		throw rawStatusError(response.statusCode, response.body);
	}
	const tags = (response.body?.tags ?? []) as IDataObject[];
	return tags
		.filter((t) => t && t.name != null && t.id != null)
		.map((t) => ({ id: String(t.id), name: String(t.name) }));
}

const currentTagModule = (ctx: Ctx): string => asString(readCurrentParam(ctx, ['tagModule'])) ?? 'Contacts';

const tagsForDropdown = async (ctx: Ctx): Promise<TagListItem[]> => {
	const moduleName = currentTagModule(ctx);
	return withDropdownError(ctx, tagsEndpoint(moduleName), BIGIN_DROPDOWN_SCOPES.tags, async () =>
		fetchModuleTags(ctx, moduleName),
	);
};

/** Tag dropdown whose value is the tag NAME (add/remove/filter). */
export async function loadTagNameOptions(ctx: Ctx): Promise<INodePropertyOptions[]> {
	const tags = await tagsForDropdown(ctx);
	return tags.map((t) => ({ name: t.name, value: t.name, description: `Tag ID ${t.id}` }));
}

/** Tag dropdown whose value is the tag ID (delete). */
export async function loadTagIdOptions(ctx: Ctx): Promise<INodePropertyOptions[]> {
	const tags = await tagsForDropdown(ctx);
	return tags.map((t) => ({ name: t.name, value: t.id }));
}

// ---------------------------------------------------------------------------
// Accounts + company type
// ---------------------------------------------------------------------------

export interface CompanyTypeField {
	apiName: string;
	options: INodePropertyOptions[];
}

/**
 * Find the Accounts (company) type picklist in field metadata. The API name is
 * read from metadata: a picklist field named like Account_Type / Company_Type /
 * Type, else one whose label contains "type". Returns undefined when the org
 * has no such field (Bigin's standard Companies module has none).
 */
export function findCompanyTypeField(fields: IDataObject[]): CompanyTypeField | undefined {
	const picklists = fields.filter(
		(f) => Array.isArray(f.pick_list_values) && (f.pick_list_values as unknown[]).length > 0,
	);
	const byName = picklists.find((f) => /^(account_type|company_type|type)$/i.test(String(f.api_name)));
	const byLabel = picklists.find((f) =>
		/\btype\b/i.test(String(f.field_label ?? f.display_label ?? '')),
	);
	const field = byName ?? byLabel;
	if (!field) return undefined;
	return {
		apiName: String(field.api_name),
		options: ((field.pick_list_values ?? []) as IDataObject[])
			.map(picklistOption)
			.filter((o) => !NONE_VALUES.has(String(o.value).toLowerCase())),
	};
}

const companyFieldCache = new WeakMap<object, Promise<CompanyTypeField | undefined>>();

export async function fetchCompanyTypeField(ctx: Ctx): Promise<CompanyTypeField | undefined> {
	let cached = companyFieldCache.get(ctx);
	if (!cached) {
		cached = (async () => {
			const response = await zohoBiginApiRequest.call(ctx, 'GET', '/settings/fields', {}, { module: 'Accounts' });
			return findCompanyTypeField(((response?.fields ?? []) as IDataObject[]));
		})();
		companyFieldCache.set(ctx, cached);
		cached.catch(() => companyFieldCache.delete(ctx));
	}
	return cached;
}

const companyTypeFieldForDropdown = async (ctx: Ctx): Promise<CompanyTypeField | undefined> =>
	withDropdownError(ctx, fieldsEndpoint('Accounts'), BIGIN_DROPDOWN_SCOPES.fields, async () => fetchCompanyTypeField(ctx));

/** Empty only when the request succeeded and the org has no company-type picklist. */
export async function loadCompanyTypeOptions(ctx: Ctx): Promise<INodePropertyOptions[]> {
	return (await companyTypeFieldForDropdown(ctx))?.options ?? [];
}

/**
 * List accounts for the Account dropdown (paginated, alphabetical). When a
 * company type is selected and the org has a company-type field, only accounts
 * of that type are listed.
 */
export async function loadAccountOptions(ctx: Ctx): Promise<INodePropertyOptions[]> {
	const typeFilter = asString(readCollectionValue(ctx, 'additionalFields', 'companyTypeFilter'));
	const typeField = typeFilter ? await companyTypeFieldForDropdown(ctx) : undefined;
	const fields = ['id', 'Account_Name', ...(typeField ? [typeField.apiName] : [])].join(',');

	const accounts = await withDropdownError(ctx, ACCOUNTS_ENDPOINT, BIGIN_DROPDOWN_SCOPES.modules, async () => {
		const rows: IDataObject[] = [];
		for (let page = 1; page <= ACCOUNT_MAX_PAGES; page++) {
			const response = await zohoBiginApiRequest.call(ctx, 'GET', '/Accounts', {}, {
				fields,
				per_page: ACCOUNT_PAGE_SIZE,
				page,
			});
			rows.push(...((response?.data ?? []) as IDataObject[]));
			if (!response?.info?.more_records) break;
		}
		return rows;
	});

	return accounts
		.filter((a) => a.id != null && (!typeFilter || !typeField || String(a[typeField.apiName] ?? '') === typeFilter))
		.map((a) => ({ name: String(a.Account_Name ?? a.id), value: String(a.id) }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

/** Contact fields: turn the Account dropdown/ID into the lookup object and drop UI-only keys. */
export function prepareContactAccount(fields: IDataObject): IDataObject {
	const out: IDataObject = { ...fields };
	const picked = asString(out.accountSelect);
	delete out.accountSelect;
	delete out.companyTypeFilter;
	if (picked) {
		out.Account_Name = { id: picked };
	} else if (typeof out.Account_Name === 'string') {
		const text = out.Account_Name.trim();
		if (/^\d+$/.test(text)) {
			out.Account_Name = { id: text };
		} else if (text.startsWith('{')) {
			try {
				out.Account_Name = JSON.parse(text);
			} catch {
				// leave as is
			}
		} else if (text === '') {
			delete out.Account_Name;
		}
	}
	return out;
}

/** Account fields: write the company type under the org's real field API name. */
export async function prepareAccountFields(ctx: Ctx, fields: IDataObject): Promise<IDataObject> {
	const out: IDataObject = { ...fields };
	if (out.Industry === '') {
		delete out.Industry;
	}
	if (out.Account_Type === undefined || out.Account_Type === '') {
		delete out.Account_Type;
		return out;
	}
	try {
		const field = await fetchCompanyTypeField(ctx);
		if (field && field.apiName !== 'Account_Type') {
			out[field.apiName] = out.Account_Type;
			delete out.Account_Type;
		}
	} catch {
		// keep the key as given
	}
	return out;
}
