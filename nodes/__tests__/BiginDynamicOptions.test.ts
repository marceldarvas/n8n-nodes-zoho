// ABOUTME: Bigin live dropdowns and field preparation, driven through loadOptions and the node handlers.
// ABOUTME: Fakes requestOAuth2 and checks options returned, requests sent, and load errors.
import type { IDataObject, IExecuteFunctions, ILoadOptionsFunctions, INodePropertyOptions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { ZohoBigin } from '../ZohoBigin.node';
import {
	findCompanyTypeField,
	findLayoutIdForPipeline,
	parsePipelines,
	prepareAccountFields,
	prepareContactAccount,
	prepareDealFields,
} from '../BiginDynamicOptions';
import { handleTagOperations, readTagNames } from '../BiginTagOperations';

// Synthetic metadata: the shape Bigin returns, with made-up names.
const pick = (name: string, maps?: IDataObject[]) => ({
	display_value: name,
	actual_value: name,
	...(maps ? { maps } : {}),
});
const layouts: IDataObject[] = [
	{
		id: 'L1',
		name: 'Layout One',
		status: 'active',
		sections: [
			{
				fields: [
					{
						api_name: 'Sub_Pipeline',
						pick_list_values: [
							pick('-None-'),
							pick('Alpha', [{ api_name: 'Stage', pick_list_values: [pick('A1'), pick('A2')] }]),
							pick('Beta', [{ api_name: 'Stage', pick_list_values: [pick('B1'), pick('A2')] }]),
						],
					},
					{ api_name: 'Stage', pick_list_values: [pick('A1'), pick('A2'), pick('B1')] },
				],
			},
		],
	},
	{
		id: 'L2',
		name: 'Layout Two',
		status: 'active',
		sections: [
			{
				fields: [
					{
						api_name: 'Sub_Pipeline',
						pick_list_values: [pick('Gamma', [{ api_name: 'Stage', pick_list_values: [pick('G1')] }])],
					},
				],
			},
		],
	},
	{ id: 'L3', name: 'Inactive', status: 'inactive', sections: [] },
];

interface Call {
	method: string;
	url: string;
	qs?: IDataObject;
	body?: IDataObject;
}

function makeCtx(
	responder: (call: Call) => unknown,
	current: Record<string, unknown> = {},
	params: Record<string, unknown> = {},
) {
	const calls: Call[] = [];
	const ctx = {
		getCredentials: async () => ({ accessTokenUrl: 'https://accounts.zoho.eu/oauth/v2/token' }),
		getNode: () => ({ name: 'Zoho Bigin', type: 'x', typeVersion: 1, position: [0, 0], parameters: {}, id: '1' }),
		getCurrentNodeParameter: (name: string) => {
			if (name in current) return current[name];
			return undefined;
		},
		getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback),
		helpers: {
			requestOAuth2: async (_c: string, options: Call) => {
				const call: Call = { method: options.method, url: options.url, qs: options.qs, body: options.body };
				calls.push(call);
				const body = responder(call) as IDataObject | undefined;
				// v2 raw requests read the full response; v1 requests get the parsed body.
				// A responder may return { __status, body } to simulate an HTTP error status.
				if (call.url.includes('/bigin/v2/')) {
					if (body && typeof body.__status === 'number') {
						return { statusCode: body.__status, headers: {}, body: body.body };
					}
					return { statusCode: 200, headers: {}, body };
				}
				return body;
			},
		},
	};
	return { ctx: ctx as unknown as ILoadOptionsFunctions & IExecuteFunctions, calls };
}

const node = new ZohoBigin();
const methods = node.methods.loadOptions as Record<string, (this: ILoadOptionsFunctions) => Promise<INodePropertyOptions[]>>;

function clearMetadataCache(): void {
	(ZohoBigin as unknown as { metadataCache: Map<string, unknown> }).metadataCache.clear();
}

describe('parsePipelines / layouts', () => {
	it('reads pipelines and their stages from layout dependency maps, skipping -None- and inactive layouts', () => {
		const pipelines = parsePipelines(layouts);
		expect(pipelines.map((p) => [p.value, p.layoutId, p.stages.map((s) => s.value)])).toEqual([
			['Alpha', 'L1', ['A1', 'A2']],
			['Beta', 'L1', ['B1', 'A2']],
			['Gamma', 'L2', ['G1']],
		]);
	});

	it('finds the unique layout for a pipeline (case-insensitive) and none when unknown', () => {
		expect(findLayoutIdForPipeline(layouts, 'Gamma')).toBe('L2');
		expect(findLayoutIdForPipeline(layouts, 'gamma')).toBe('L2');
		expect(findLayoutIdForPipeline(layouts, 'Nope')).toBeUndefined();
	});

	it('does not guess when a pipeline name exists in two layouts', () => {
		const dup = [
			...layouts,
			{ id: 'L4', name: 'Dup', sections: [{ fields: [{ api_name: 'P', pick_list_values: [pick('Alpha', [{ api_name: 'Stage', pick_list_values: [] }])] }] }] },
		];
		expect(findLayoutIdForPipeline(dup, 'Alpha')).toBeUndefined();
	});
});

describe('Pipeline / Stage / Layout dropdowns', () => {
	const layoutResponder = (call: Call) => {
		expect(call.method).toBe('GET');
		expect(call.url).toBe('https://www.zohoapis.eu/bigin/v2/settings/layouts');
		expect(call.qs).toEqual({ module: 'Pipelines' });
		return { layouts };
	};

	it('getPipelineOptions lists live pipelines and notes the layout when several exist', async () => {
		const { ctx } = makeCtx(layoutResponder);
		const options = await methods.getPipelineOptions.call(ctx);
		expect(options.map((o: INodePropertyOptions) => o.value)).toEqual(['Alpha', 'Beta', 'Gamma']);
		expect(options[0].description).toBe('Layout: Layout One');
	});

	it('getStageOptions narrows to the chosen pipeline (loadOptionsDependsOn)', async () => {
		const { ctx } = makeCtx(layoutResponder, { 'additionalFields.Pipeline': 'Beta' });
		const options = await methods.getStageOptions.call(ctx);
		expect(options.map((o: INodePropertyOptions) => o.value)).toEqual(['B1', 'A2']);
	});

	it('getStageOptions falls back to every stage when no pipeline is chosen', async () => {
		const { ctx } = makeCtx(layoutResponder);
		const options = await methods.getStageOptions.call(ctx);
		expect(options.map((o: INodePropertyOptions) => o.value)).toEqual(['A1', 'A2', 'B1']);
	});

	it('getStageOptions falls back to all stages for an unknown (expression) pipeline value', async () => {
		const { ctx } = makeCtx(layoutResponder, { 'additionalFields.Pipeline': '={{ $json.p }}' });
		expect((await methods.getStageOptions.call(ctx)).map((o: INodePropertyOptions) => o.value)).toEqual(['A1', 'A2', 'B1']);
	});

	it('getDealLayoutOptions lists active layouts by id', async () => {
		const { ctx } = makeCtx(layoutResponder);
		expect(await methods.getDealLayoutOptions.call(ctx)).toEqual([
			{ name: 'Layout One', value: 'L1' },
			{ name: 'Layout Two', value: 'L2' },
		]);
	});

	it('prepareDealFields resolves Layout from Pipeline on create but not on update, and converts a bare id', async () => {
		const { ctx, calls } = makeCtx(layoutResponder);
		expect(await prepareDealFields(ctx, { Pipeline: 'Gamma', Stage: 'G1', Amount: 5, Description: '' }, true)).toEqual({
			Pipeline: 'Gamma',
			Stage: 'G1',
			Amount: 5,
			Layout: { id: 'L2' },
		});
		expect(calls).toHaveLength(1);
		const second = makeCtx(layoutResponder);
		expect(await prepareDealFields(second.ctx, { Pipeline: 'Gamma' }, false)).toEqual({ Pipeline: 'Gamma' });
		expect(second.calls).toHaveLength(0);
		const third = makeCtx(layoutResponder);
		expect(await prepareDealFields(third.ctx, { Layout: '123', Pipeline: 'Gamma' }, true)).toEqual({
			Layout: { id: '123' },
			Pipeline: 'Gamma',
		});
		expect(third.calls).toHaveLength(0);
	});

	it('prepareDealFields turns a bare id or JSON text in Contact/Account lookups into { id }', async () => {
		const { ctx } = makeCtx(layoutResponder);
		expect(
			await prepareDealFields(ctx, { Contact_Name: '123', Account_Name: '{"id": "9"}' }, false),
		).toEqual({ Contact_Name: { id: '123' }, Account_Name: { id: '9' } });
	});

	it('prepareDealFields never fails the write when the layout lookup fails', async () => {
		const { ctx } = makeCtx(() => {
			throw new Error('boom');
		});
		await expect(prepareDealFields(ctx, { Pipeline: 'Gamma' }, true)).resolves.toEqual({ Pipeline: 'Gamma' });
	});
});

describe('dropdown request failures surface as errors', () => {
	beforeEach(clearMetadataCache);

	const fail = (statusCode: number, message: string) => () => {
		const err: { statusCode?: number } & Error = new Error(message);
		err.statusCode = statusCode;
		throw err;
	};
	/** v2 raw request that answers with an HTTP error status and a JSON body (no throw). */
	const v2Status = (statusCode: number, body: IDataObject) => (ctxCall: Call) =>
		ctxCall.url.includes('/bigin/v2/') ? { __status: statusCode, body } : {};

	const expectDropdownError = async (
		run: Promise<unknown>,
		endpoint: string,
		scope: string,
	) => {
		let caught: unknown;
		try {
			await run;
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(NodeOperationError);
		const message = (caught as Error).message;
		expect(message).toContain(endpoint);
		expect(message).toContain(scope);
		expect(message).toContain('Switch this parameter to expression mode and enter the API value directly.');
		return message;
	};

	const layoutCases: Array<[string, string]> = [
		['getPipelineOptions', 'pipelines'],
		['getStageOptions', 'stages'],
		['getDealLayoutOptions', 'layouts'],
	];
	for (const [method] of layoutCases) {
		it(`${method} throws naming settings/layouts and ZohoBigin.settings.layouts.READ when the request fails`, async () => {
			const { ctx, calls } = makeCtx(fail(401, 'invalid oauth scope'));
			const message = await expectDropdownError(
				methods[method].call(ctx),
				'GET /bigin/v2/settings/layouts?module=Pipelines',
				'ZohoBigin.settings.layouts.READ',
			);
			expect(message).toContain('invalid oauth scope');
			// No fallback source is tried after the failure.
			expect(calls.every((c) => c.url.includes('/settings/layouts'))).toBe(true);
		});
	}

	it('a layouts HTTP error status (OAUTH_SCOPE_MISMATCH body) also throws', async () => {
		const { ctx } = makeCtx(v2Status(401, { code: 'OAUTH_SCOPE_MISMATCH', message: 'invalid oauth scope to access this URL' }));
		const message = await expectDropdownError(
			methods.getPipelineOptions.call(ctx),
			'GET /bigin/v2/settings/layouts?module=Pipelines',
			'ZohoBigin.settings.layouts.READ',
		);
		expect(message).toContain('HTTP 401: OAUTH_SCOPE_MISMATCH');
	});

	for (const method of ['getTagNameOptions', 'getTagIdOptions']) {
		it(`${method} throws naming settings/tags and ZohoBigin.settings.tags.READ on an HTTP error status`, async () => {
			const { ctx } = makeCtx(v2Status(401, { code: 'OAUTH_SCOPE_MISMATCH', message: 'invalid oauth scope' }), { tagModule: 'Accounts' });
			await expectDropdownError(
				methods[method].call(ctx),
				'GET /bigin/v2/settings/tags?module=Accounts',
				'ZohoBigin.settings.tags.READ',
			);
		});

		it(`${method} throws when the tags request itself fails`, async () => {
			const { ctx } = makeCtx(fail(400, 'boom'));
			await expectDropdownError(
				methods[method].call(ctx),
				'GET /bigin/v2/settings/tags?module=Contacts',
				'ZohoBigin.settings.tags.READ',
			);
		});
	}

	it('getAccountOptions throws naming /Accounts and ZohoBigin.modules.READ', async () => {
		const { ctx } = makeCtx(fail(401, 'no access'));
		await expectDropdownError(methods.getAccountOptions.call(ctx), 'GET /bigin/v1/Accounts', 'ZohoBigin.modules.READ');
	});

	it('getAccountOptions with a company type filter throws naming settings/fields when metadata fails', async () => {
		const { ctx } = makeCtx(fail(401, 'no access'), { 'additionalFields.companyTypeFilter': 'Partner' });
		await expectDropdownError(
			methods.getAccountOptions.call(ctx),
			'GET /bigin/v1/settings/fields?module=Accounts',
			'ZohoBigin.settings.fields.READ',
		);
	});

	it('getCompanyTypeOptions throws naming settings/fields and ZohoBigin.settings.fields.READ', async () => {
		const { ctx } = makeCtx(fail(401, 'no access'));
		await expectDropdownError(
			methods.getCompanyTypeOptions.call(ctx),
			'GET /bigin/v1/settings/fields?module=Accounts',
			'ZohoBigin.settings.fields.READ',
		);
	});

	const picklistCases: Array<[string, string]> = [
		['getAccountIndustryOptions', 'Accounts'],
		['getTaskPriorityOptions', 'Tasks'],
		['getTaskStatusOptions', 'Tasks'],
	];
	for (const [method, moduleName] of picklistCases) {
		it(`${method} throws (no built-in fallback) naming settings/fields?module=${moduleName}`, async () => {
			const { ctx } = makeCtx(fail(401, 'no access'));
			await expectDropdownError(
				methods[method].call(ctx),
				`GET /bigin/v1/settings/fields?module=${moduleName}`,
				'ZohoBigin.settings.fields.READ',
			);
		});
	}

	it('getStageOptions reads the Deals Stage picklist only when layouts load but carry no stages', async () => {
		const { ctx, calls } = makeCtx((call) => {
			if (call.url.includes('/settings/layouts')) return { layouts: [] };
			expect(call.url).toBe('https://www.zohoapis.eu/bigin/v1/settings/fields?module=Deals');
			return { fields: [{ api_name: 'Stage', pick_list_values: [pick('-None-'), pick('Qualification'), pick('Closed Won')] }] };
		});
		expect((await methods.getStageOptions.call(ctx)).map((o: INodePropertyOptions) => o.value)).toEqual(['Qualification', 'Closed Won']);
		expect(calls).toHaveLength(2);
	});

	it('getStageOptions throws naming settings/fields when that Stage picklist request fails', async () => {
		const { ctx } = makeCtx((call) => {
			if (call.url.includes('/settings/layouts')) return { layouts: [] };
			throw new Error('fields down');
		});
		await expectDropdownError(
			methods.getStageOptions.call(ctx),
			'GET /bigin/v1/settings/fields?module=Deals',
			'ZohoBigin.settings.fields.READ',
		);
	});

	it('the GDPR dropdown keeps its own fallback when the request fails', async () => {
		const { ctx } = makeCtx(fail(401, 'no access'));
		const options = await methods.getDataProcessingBasisOptions.call(ctx);
		expect(options.length).toBeGreaterThan(0);
	});
});

describe('Tag dropdowns', () => {
	const tagResponder = (call: Call) => {
		expect(call.method).toBe('GET');
		expect(call.url).toBe('https://www.zohoapis.eu/bigin/v2/settings/tags');
		return { tags: [{ id: '11', name: 'One' }, { id: '12', name: 'Two' }] };
	};

	it('getTagNameOptions lists the tags of the selected module by name', async () => {
		const { ctx, calls } = makeCtx(tagResponder, { tagModule: 'Accounts' });
		const options = await methods.getTagNameOptions.call(ctx);
		expect(calls[0].qs).toEqual({ module: 'Accounts' });
		expect(options.map((o: INodePropertyOptions) => o.value)).toEqual(['One', 'Two']);
	});

	it('getTagIdOptions lists the same tags by id, defaulting the module to Contacts', async () => {
		const { ctx, calls } = makeCtx(tagResponder);
		const options = await methods.getTagIdOptions.call(ctx);
		expect(calls[0].qs).toEqual({ module: 'Contacts' });
		expect(options).toEqual([
			{ name: 'One', value: '11' },
			{ name: 'Two', value: '12' },
		]);
	});

	it('picked tags and typed names are merged without duplicates for add/remove', () => {
		const { ctx } = makeCtx(() => ({}), {}, { tagNames: 'one, New', tagSelect: ['ONE', 'Two'] });
		expect(readTagNames(ctx, 0)).toEqual(['one', 'New', 'Two']);
	});

	it('removeTags sends the dropdown selection', async () => {
		const { ctx, calls } = makeCtx(
			() => ({ data: [{ code: 'SUCCESS', status: 'success', message: 'ok', details: { id: '5' } }] }),
			{},
			{ tagModule: 'Contacts', recordIds: '5', tagNames: '', tagSelect: ['One'], tagOptions: {} },
		);
		await handleTagOperations(ctx, 'removeTags', 0);
		expect(calls[0].body).toEqual({ ids: ['5'], tags: [{ name: 'One' }] });
	});

	it('deleteTags uses ids picked in the dropdown', async () => {
		const { ctx, calls } = makeCtx(
			() => ({ data: [{ code: 'SUCCESS', status: 'success', message: 'deleted', details: { id: '11' } }] }),
			{},
			{ tagModule: 'Contacts', tagIds: '', tagNames: '', tagIdSelect: ['11'], tagOptions: {} },
		);
		await handleTagOperations(ctx, 'deleteTags', 0);
		expect(calls).toHaveLength(1);
		expect(calls[0].method).toBe('DELETE');
		expect(calls[0].url).toBe('https://www.zohoapis.eu/bigin/v2/settings/tags/11');
	});
});

describe('Accounts and company type', () => {
	const typeField = {
		api_name: 'Org_Kind',
		field_label: 'Company Type',
		pick_list_values: [pick('-None-'), pick('Customer'), pick('Partner')],
	};
	const fieldsResponse = { fields: [{ api_name: 'Account_Name' }, { api_name: 'Industry_X', pick_list_values: [] }, typeField] };

	it('findCompanyTypeField discovers the picklist by metadata and drops -None-', () => {
		expect(findCompanyTypeField(fieldsResponse.fields as IDataObject[])).toEqual({
			apiName: 'Org_Kind',
			options: [
				{ name: 'Customer', value: 'Customer' },
				{ name: 'Partner', value: 'Partner' },
			],
		});
		expect(findCompanyTypeField([{ api_name: 'Account_Type', pick_list_values: [pick('X')] }])?.apiName).toBe('Account_Type');
		expect(findCompanyTypeField([{ api_name: 'Account_Name' }])).toBeUndefined();
	});

	it('getCompanyTypeOptions reads Accounts field metadata; empty when the org has none', async () => {
		const a = makeCtx((call) => {
			expect(call.url).toBe('https://www.zohoapis.eu/bigin/v1/settings/fields');
			expect(call.qs).toEqual({ module: 'Accounts' });
			return fieldsResponse;
		});
		expect((await methods.getCompanyTypeOptions.call(a.ctx)).map((o: INodePropertyOptions) => o.value)).toEqual(['Customer', 'Partner']);
		const b = makeCtx(() => ({ fields: [{ api_name: 'Account_Name' }] }));
		expect(await methods.getCompanyTypeOptions.call(b.ctx)).toEqual([]);
	});

	it('getAccountOptions paginates and sorts', async () => {
		const { ctx, calls } = makeCtx((call) =>
			call.qs?.page === 1
				? { data: [{ id: '2', Account_Name: 'Zed' }, { id: '1', Account_Name: 'Acme' }], info: { more_records: true } }
				: { data: [{ id: '3', Account_Name: 'Mid' }], info: { more_records: false } },
		);
		const options = await methods.getAccountOptions.call(ctx);
		expect(calls.map((c) => c.qs)).toEqual([
			{ fields: 'id,Account_Name', per_page: 200, page: 1 },
			{ fields: 'id,Account_Name', per_page: 200, page: 2 },
		]);
		expect(options).toEqual([
			{ name: 'Acme', value: '1' },
			{ name: 'Mid', value: '3' },
			{ name: 'Zed', value: '2' },
		]);
	});

	it('getAccountOptions filters by the chosen company type using the discovered field name', async () => {
		const { ctx, calls } = makeCtx(
			(call) =>
				call.url.endsWith('/settings/fields')
					? fieldsResponse
					: { data: [{ id: '1', Account_Name: 'Acme', Org_Kind: 'Customer' }, { id: '2', Account_Name: 'Pal', Org_Kind: 'Partner' }] },
			{ 'additionalFields.companyTypeFilter': 'Partner' },
		);
		const options = await methods.getAccountOptions.call(ctx);
		expect(options).toEqual([{ name: 'Pal', value: '2' }]);
		expect(calls[1].qs?.fields).toBe('id,Account_Name,Org_Kind');
	});

	it('prepareContactAccount sets the Account_Name lookup and strips UI-only keys', () => {
		expect(prepareContactAccount({ accountSelect: '99', companyTypeFilter: 'Partner', Account_Name: '5', Email: 'x@example.invalid' })).toEqual({
			Account_Name: { id: '99' },
			Email: 'x@example.invalid',
		});
		expect(prepareContactAccount({ Account_Name: '12345' })).toEqual({ Account_Name: { id: '12345' } });
		expect(prepareContactAccount({ Account_Name: '{"id": "7"}' })).toEqual({ Account_Name: { id: '7' } });
		expect(prepareContactAccount({ Account_Name: '' })).toEqual({});
		expect(prepareContactAccount({ Account_Name: { id: '3' } })).toEqual({ Account_Name: { id: '3' } });
	});

	it('prepareAccountFields writes the company type under the real API name', async () => {
		const { ctx } = makeCtx(() => fieldsResponse);
		expect(await prepareAccountFields(ctx, { Account_Type: 'Partner', Website: 'w' })).toEqual({ Org_Kind: 'Partner', Website: 'w' });
		const none = makeCtx(() => ({ fields: [] }));
		expect(await prepareAccountFields(none.ctx, { Account_Type: 'Partner' })).toEqual({ Account_Type: 'Partner' });
		expect(await prepareAccountFields(none.ctx, { Account_Type: '' })).toEqual({});
		expect(await prepareAccountFields(none.ctx, { Industry: '', Website: 'w' })).toEqual({ Website: 'w' });
		expect(await prepareAccountFields(none.ctx, { Industry: 'Gov' })).toEqual({ Industry: 'Gov' });
	});
});

describe('Accounts Industry and Tasks Priority/Status dropdowns', () => {
	const clearCache = clearMetadataCache;
	beforeEach(clearCache);

	const picklist = (apiName: string, values: string[]) => ({
		fields: [{
			api_name: apiName,
			pick_list_values: [
				{ display_value: '-None-', actual_value: '-None-' },
				...values.map((value) => ({ display_value: value, actual_value: value })),
			],
		}],
	});

	it('getAccountIndustryOptions loads Accounts Industry and drops -None-', async () => {
		const { ctx, calls } = makeCtx(() => picklist('Industry', ['Gov', 'Space']));
		expect(await methods.getAccountIndustryOptions.call(ctx)).toEqual([
			{ name: 'Gov', value: 'Gov' },
			{ name: 'Space', value: 'Space' },
		]);
		expect(calls[0].url).toBe('https://www.zohoapis.eu/bigin/v1/settings/fields?module=Accounts');
	});

	it('getAccountIndustryOptions uses the built-in list only when the request succeeds without an Industry field', async () => {
		const missing = makeCtx(() => ({ fields: [] }));
		const values = (await methods.getAccountIndustryOptions.call(missing.ctx)).map((o: INodePropertyOptions) => o.value);
		expect(values).toEqual([
			'Technology', 'Healthcare', 'Finance', 'Manufacturing', 'Retail', 'Education', 'Consulting', 'Real Estate', 'Other',
		]);
	});

	it('getTaskPriorityOptions and getTaskStatusOptions load the Tasks picklists', async () => {
		const priority = makeCtx(() => picklist('Priority', ['Urgent']));
		expect(await methods.getTaskPriorityOptions.call(priority.ctx)).toEqual([{ name: 'Urgent', value: 'Urgent' }]);
		expect(priority.calls[0].url).toBe('https://www.zohoapis.eu/bigin/v1/settings/fields?module=Tasks');

		clearCache();
		const status = makeCtx(() => picklist('Status', ['Waiting on someone else']));
		expect(await methods.getTaskStatusOptions.call(status.ctx)).toEqual([
			{ name: 'Waiting on someone else', value: 'Waiting on someone else' },
		]);
	});

	it('task picklists fall back to the built-in lists when metadata is empty', async () => {
		const { ctx } = makeCtx(() => ({ fields: [{ api_name: 'Subject' }] }));
		expect((await methods.getTaskPriorityOptions.call(ctx)).map((o: INodePropertyOptions) => o.value)).toEqual([
			'Highest', 'High', 'Normal', 'Low', 'Lowest',
		]);
		expect((await methods.getTaskStatusOptions.call(ctx)).map((o: INodePropertyOptions) => o.value)).toEqual([
			'Not Started', 'In Progress', 'Completed', 'Deferred', 'Waiting for input',
		]);
	});
});

describe('node descriptions', () => {
	/** Loose view of a node property: options, collections and fixed collections nest the same way. */
	interface Prop {
		name?: string;
		options?: Prop[];
		values?: Prop[];
		typeOptions?: { loadOptionsMethod?: string };
		displayOptions?: { show?: { resource?: string[]; operation?: string[] } };
	}
	const props = node.description.properties as unknown as Prop[];
	const find = (resource: string, key: string, op?: string): Prop[] =>
		props
			.filter((p) => p.displayOptions?.show?.resource?.includes(resource) && (!op || p.displayOptions.show.operation?.includes(op)))
			.flatMap((p) => (p.options ?? []).filter((o) => o.name === key));

	it('Stage has no hardcoded options and every dynamic field names a loadOptions method that exists', () => {
		const stage = find('pipeline', 'Stage', 'createPipeline')[0];
		expect(stage.options).toBeUndefined();
		expect(stage.typeOptions?.loadOptionsMethod).toBe('getStageOptions');
		const used = new Set<string>();
		const walk = (list: Prop[]): void =>
			list.forEach((p) => {
				if (p.typeOptions?.loadOptionsMethod) used.add(p.typeOptions.loadOptionsMethod);
				if (p.options) walk(p.options);
				if (p.values) walk(p.values);
			});
		walk(props);
		for (const name of ['getPipelineOptions', 'getStageOptions', 'getDealLayoutOptions', 'getTagNameOptions', 'getTagIdOptions', 'getAccountOptions', 'getCompanyTypeOptions', 'getAccountIndustryOptions', 'getTaskPriorityOptions', 'getTaskStatusOptions', 'getDataProcessingBasisOptions']) {
			expect(used.has(name)).toBe(true);
		}
		for (const [resource, key, op, method] of [
			['account', 'Industry', 'createAccount', 'getAccountIndustryOptions'],
			['task', 'Priority', 'createTask', 'getTaskPriorityOptions'],
			['task', 'Status', 'updateTask', 'getTaskStatusOptions'],
		] as const) {
			const field = find(resource, key, op)[0];
			expect(field.options).toBeUndefined();
			expect(field.typeOptions?.loadOptionsMethod).toBe(method);
		}
		for (const name of used) {
			expect(typeof methods[name]).toBe('function');
		}
	});

	it('contact and account create/update expose the Account and Company Type dropdowns', () => {
		const contact = find('contact', 'accountSelect', 'updateContact');
		const company = find('contact', 'companyTypeFilter', 'createContact');
		const accountType = find('account', 'Account_Type', 'updateAccount');
		expect(contact).toHaveLength(1);
		expect(company).toHaveLength(1);
		expect(accountType).toHaveLength(1);
	});
});
