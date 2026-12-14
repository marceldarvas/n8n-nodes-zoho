// ABOUTME: Integration tests for the Zoho Sheets node's execute(): request shape and output parsing.
// ABOUTME: Runs the real node and helpers; only the OAuth2 HTTP boundary is stubbed.

import { ZohoSheets } from '../ZohoSheets.node';
import { createExecuteContext } from '../../test/executeContext';

describe('ZohoSheets execute', () => {
	const node = new ZohoSheets();

	it('lists workbooks with form-encoded parameters and parses the raw response', async () => {
		const { context, requestOAuth2 } = createExecuteContext({
			operation: 'list',
			sortOption: 'recently_modified',
			startIndex: 1,
			count: 50,
		});
		requestOAuth2.mockResolvedValue('{"status":"success","workbooks":[{"resource_id":"abc"}]}');

		const [output] = await node.execute.call(context);

		const [credentialType, options] = requestOAuth2.mock.calls[0];
		expect(credentialType).toBe('zohoApi');
		expect(options).toEqual({
			method: 'POST',
			baseURL: 'https://sheet.zoho.eu/api/v2',
			uri: '/workbooks',
			form: {
				method: 'workbook.list',
				start_index: 1,
				count: 50,
				sort_option: 'recently_modified',
			},
		});
		expect(output).toEqual([
			{ json: { status: 'success', workbooks: [{ resource_id: 'abc' }] }, pairedItem: { item: 0 } },
		]);
	});

	it('creates a workbook via POST /create', async () => {
		const { context, requestOAuth2 } = createExecuteContext({
			operation: 'create',
			workbookName: 'Q4 report',
		});
		requestOAuth2.mockResolvedValue('{"status":"success","resource_id":"xyz"}');

		const [output] = await node.execute.call(context);

		expect(requestOAuth2.mock.calls[0][1]).toEqual({
			method: 'POST',
			baseURL: 'https://sheet.zoho.eu/api/v2',
			uri: '/create',
			form: { method: 'workbook.create', workbook_name: 'Q4 report' },
		});
		expect(output[0].json).toEqual({ status: 'success', resource_id: 'xyz' });
	});

	it('adds records to a worksheet by name', async () => {
		const { context, requestOAuth2 } = createExecuteContext({
			operation: 'addRecords',
			resourceId: 'res123',
			worksheetName: 'Sheet1',
			worksheetId: '',
			headerRow: 1,
			jsonData: '[{"Name":"Joe"}]',
		});
		requestOAuth2.mockResolvedValue('{"status":"success"}');

		await node.execute.call(context);

		expect(requestOAuth2.mock.calls[0][1]).toEqual({
			method: 'POST',
			baseURL: 'https://sheet.zoho.eu/api/v2',
			uri: '/res123',
			form: {
				method: 'worksheet.records.add',
				json_data: '[{"Name":"Joe"}]',
				header_row: 1,
				worksheet_name: 'Sheet1',
			},
		});
	});
});
