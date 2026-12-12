import type { IDataObject, IExecuteFunctions, ILoadOptionsFunctions } from 'n8n-workflow';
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
			requestOAuth2: async (_c: string, options: any) => {
				const call = { method: options.method, url: options.url, qs: options.qs, body: options.body };
				calls.push(call);
				const body = responder(call);
				// v2 raw requests read the full response; v1 requests get the parsed body.
				return call.url.includes('/bigin/v2/') ? { statusCode: 200, headers: {}, body } : body;
			},
		},
	};
	return { ctx: ctx as unknown as ILoadOptionsFunctions & IExecuteFunctions, calls };
}

const node = new ZohoBigin();
const methods = node.methods.loadOptions as Record<string, (this: ILoadOptionsFunctions) => Promise<any[]>>;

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
		expect(options.map((o: any) => o.value)).toEqual(['Alpha', 'Beta', 'Gamma']);
		expect(options[0].description).toBe('Layout: Layout One');
	});

	it('getStageOptions narrows to the chosen pipeline (loadOptionsDependsOn)', async () => {
		const { ctx } = makeCtx(layoutResponder, { 'additionalFields.Pipeline': 'Beta' });
		const options = await methods.getStageOptions.call(ctx);
		expect(options.map((o: any) => o.value)).toEqual(['B1', 'A2']);
	});

	it('getStageOptions falls back to every stage when no pipeline is chosen', async () => {
		const { ctx } = makeCtx(layoutResponder);
		const options = await methods.getStageOptions.call(ctx);
		expect(options.map((o: any) => o.value)).toEqual(['A1', 'A2', 'B1']);
	});

	it('getStageOptions falls back to all stages for an unknown (expression) pipeline value', async () => {
		const { ctx } = makeCtx(layoutResponder, { 'additionalFields.Pipeline': '={{ $json.p }}' });
		expect((await methods.getStageOptions.call(ctx)).map((o: any) => o.value)).toEqual(['A1', 'A2', 'B1']);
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

describe('layout fetch fallback', () => {
	it('getStageOptions uses the Deals Stage picklist when layout metadata cannot be loaded', async () => {
		((ZohoBigin as any).metadataCache as Map<string, unknown>).clear();
		const { ctx, calls } = makeCtx((call) => {
			if (call.url.includes('/settings/layouts')) {
				const err: { statusCode?: number } & Error = new Error('layouts down');
				err.statusCode = 400;
				throw err;
			}
			expect(call.url).toBe('https://www.zohoapis.eu/bigin/v1/settings/fields?module=Deals');
			return {
				fields: [{
					api_name: 'Stage',
					pick_list_values: [pick('-None-'), pick('Qualification'), pick('Closed Won')],
				}],
			};
		});
		expect((await methods.getStageOptions.call(ctx)).map((o: any) => o.value)).toEqual(['Qualification', 'Closed Won']);
		expect(calls.some((c) => c.url.includes('/settings/fields?module=Deals'))).toBe(true);
	});

	it('getStageOptions returns an empty list when layouts and the Stage picklist both fail', async () => {
		((ZohoBigin as any).metadataCache as Map<string, unknown>).clear();
		const { ctx } = makeCtx(() => {
			const err: { statusCode?: number } & Error = new Error('down');
			err.statusCode = 400;
			throw err;
		});
		expect(await methods.getStageOptions.call(ctx)).toEqual([]);
	});

	it('falls back to v1 Deals layouts (Stage only) when v2 fails; no pipelines, all stages', async () => {
		const v1Layouts = [{ id: 'V1', name: 'Old', status: 0, sections: [{ fields: [{ api_name: 'Stage', pick_list_values: [pick('S1'), pick('S2')] }] }] }];
		const { ctx, calls } = makeCtx((call) => {
			if (call.url.includes('/bigin/v2/')) throw new Error('v2 down');
			return { layouts: v1Layouts };
		});
		expect(await methods.getPipelineOptions.call(ctx)).toEqual([]);
		expect((await methods.getStageOptions.call(ctx)).map((o: any) => o.value)).toEqual(['S1', 'S2']);
		expect(calls.some((c) => c.url === 'https://www.zohoapis.eu/bigin/v1/settings/layouts' && c.qs?.module === 'Deals')).toBe(true);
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
		expect(options.map((o: any) => o.value)).toEqual(['One', 'Two']);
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
		expect((await methods.getCompanyTypeOptions.call(a.ctx)).map((o: any) => o.value)).toEqual(['Customer', 'Partner']);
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
	const clearCache = () => ((ZohoBigin as any).metadataCache as Map<string, unknown>).clear();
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

	it('getAccountIndustryOptions uses the built-in list when the field is missing or the request fails', async () => {
		const missing = makeCtx(() => ({ fields: [] }));
		const values = (await methods.getAccountIndustryOptions.call(missing.ctx)).map((o: any) => o.value);
		expect(values).toEqual([
			'Technology', 'Healthcare', 'Finance', 'Manufacturing', 'Retail', 'Education', 'Consulting', 'Real Estate', 'Other',
		]);

		clearCache();
		const failed = makeCtx(() => {
			const err: { statusCode?: number } & Error = new Error('nope');
			err.statusCode = 401;
			throw err;
		});
		expect((await methods.getAccountIndustryOptions.call(failed.ctx))[0]).toEqual({ name: 'Technology', value: 'Technology' });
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
		expect((await methods.getTaskPriorityOptions.call(ctx)).map((o: any) => o.value)).toEqual([
			'Highest', 'High', 'Normal', 'Low', 'Lowest',
		]);
		expect((await methods.getTaskStatusOptions.call(ctx)).map((o: any) => o.value)).toEqual([
			'Not Started', 'In Progress', 'Completed', 'Deferred', 'Waiting for input',
		]);
	});
});

describe('node descriptions', () => {
	const props = node.description.properties;
	const find = (resource: string, key: string, op?: string) =>
		props
			.filter((p: any) => p.displayOptions?.show?.resource?.includes(resource) && (!op || p.displayOptions.show.operation?.includes(op)))
			.flatMap((p: any) => (p.options ?? []).filter((o: any) => o.name === key));

	it('Stage has no hardcoded options and every dynamic field names a loadOptions method that exists', () => {
		const stage = find('pipeline', 'Stage', 'createPipeline')[0] as any;
		expect(stage.options).toBeUndefined();
		expect(stage.typeOptions.loadOptionsMethod).toBe('getStageOptions');
		const used = new Set<string>();
		const walk = (list: any[]) =>
			list.forEach((p) => {
				if (p.typeOptions?.loadOptionsMethod) used.add(p.typeOptions.loadOptionsMethod);
				if (p.options) walk(p.options);
				if (p.values) walk(p.values);
			});
		walk(props as any[]);
		for (const name of ['getPipelineOptions', 'getStageOptions', 'getDealLayoutOptions', 'getTagNameOptions', 'getTagIdOptions', 'getAccountOptions', 'getCompanyTypeOptions', 'getAccountIndustryOptions', 'getTaskPriorityOptions', 'getTaskStatusOptions', 'getDataProcessingBasisOptions']) {
			expect(used.has(name)).toBe(true);
		}
		for (const [resource, key, op, method] of [
			['account', 'Industry', 'createAccount', 'getAccountIndustryOptions'],
			['task', 'Priority', 'createTask', 'getTaskPriorityOptions'],
			['task', 'Status', 'updateTask', 'getTaskStatusOptions'],
		] as const) {
			const field = find(resource, key, op)[0] as any;
			expect(field.options).toBeUndefined();
			expect(field.typeOptions.loadOptionsMethod).toBe(method);
		}
		for (const name of used) {
			expect(typeof (methods as any)[name]).toBe('function');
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
