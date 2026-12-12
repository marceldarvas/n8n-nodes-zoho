// ABOUTME: Integration tests for the Zoho Tasks node's execute(): every operation's request shape.
// ABOUTME: Runs the real node and helpers; only the OAuth2 HTTP boundary is stubbed.

import type { IDataObject } from 'n8n-workflow';
import { ZohoTasks } from '../ZohoTasks.node';
import { createExecuteContext } from '../../test/executeContext';

interface OperationCase {
	operation: string;
	method: string;
	uri: string;
	body?: IDataObject;
	qs?: IDataObject;
}

const parameters = {
	groupId: 'g1',
	taskId: 't1',
	projectId: 'p1',
	status: 'inprogress',
	jsonData: '{"title":"Write report"}',
};
const jsonBody = { title: 'Write report' };
const statusQuery = { status: 'inprogress' };

const updateOperations = [
	'updateTaskTitle',
	'updateTaskDescription',
	'updateTaskPriority',
	'updateTaskStatus',
	'updateTaskProject',
	'updateTaskAssignee',
	'updateTaskDueDate',
	'updateTaskReminder',
	'updateTaskReminderBasedOnDueDate',
	'updateRecurringTask',
];

const cases: OperationCase[] = [
	{ operation: 'addGroupTask', method: 'POST', uri: '/api/tasks/groups/g1', body: jsonBody },
	{ operation: 'addPersonalTask', method: 'POST', uri: '/api/tasks/me', body: jsonBody },
	{ operation: 'addProject', method: 'POST', uri: '/api/tasks/groups/g1/projects', body: jsonBody },
	{ operation: 'getGroupTasks', method: 'GET', uri: '/api/tasks/groups/g1', qs: statusQuery },
	{ operation: 'getPersonalTasks', method: 'GET', uri: '/api/tasks/me', qs: statusQuery },
	{ operation: 'getAssignedTasks', method: 'GET', uri: '/api/tasks' },
	{ operation: 'getCreatedTasks', method: 'GET', uri: '/api/tasks' },
	{ operation: 'getGroupTask', method: 'GET', uri: '/api/tasks/groups/g1/t1' },
	{ operation: 'getPersonalTask', method: 'GET', uri: '/api/tasks/me/t1' },
	{ operation: 'getGroupSubtasks', method: 'GET', uri: '/api/tasks/groups/g1/t1/subtasks' },
	{ operation: 'getPersonalSubtasks', method: 'GET', uri: '/api/tasks/me/t1/subtasks' },
	{ operation: 'getGroupProjects', method: 'GET', uri: '/api/tasks/groups/g1/projects' },
	{ operation: 'getProjectTasks', method: 'GET', uri: '/api/tasks/groups/g1/projects/p1', qs: statusQuery },
	{ operation: 'getGroups', method: 'GET', uri: '/api/tasks/groups' },
	{ operation: 'getGroupMembers', method: 'GET', uri: '/api/tasks/groups/g1/members' },
	...updateOperations.map((operation) => ({
		operation,
		method: 'PUT',
		uri: '/api/tasks/groups/g1/t1',
		body: jsonBody,
	})),
	{ operation: 'editProject', method: 'PUT', uri: '/api/tasks/groups/g1/projects/p1', body: jsonBody },
	{ operation: 'deleteProject', method: 'DELETE', uri: '/api/tasks/groups/g1/projects/p1' },
	{ operation: 'deleteGroupTask', method: 'DELETE', uri: '/api/tasks/groups/g1/t1' },
	{ operation: 'deletePersonalTask', method: 'DELETE', uri: '/api/tasks/me/t1' },
];

describe('ZohoTasks execute', () => {
	const node = new ZohoTasks();

	it('covers every operation the node offers', () => {
		const operationProperty = node.description.properties.find((p) => p.name === 'operation');
		const offered = (operationProperty?.options as Array<{ value: string }>).map((o) => o.value).sort();
		expect(cases.map((c) => c.operation).sort()).toEqual(offered);
	});

	it.each(cases)('$operation sends $method $uri to the regional Mail host', async (c) => {
		const { context, requestOAuth2 } = createExecuteContext(
			{ ...parameters, operation: c.operation },
			'https://accounts.zoho.eu/oauth/v2/token',
		);
		requestOAuth2.mockResolvedValue({ status: { code: 200 }, data: [] });

		const [output] = await node.execute.call(context);

		const expected: IDataObject = {
			method: c.method,
			baseURL: 'https://mail.zoho.eu',
			uri: c.uri,
			json: true,
		};
		if (c.body) {
			expected.body = c.body;
		}
		if (c.qs) {
			expected.qs = c.qs;
		}
		expect(requestOAuth2).toHaveBeenCalledTimes(1);
		expect(requestOAuth2.mock.calls[0][1]).toEqual(expected);
		expect(output).toEqual([{ json: { status: { code: 200 }, data: [] }, pairedItem: { item: 0 } }]);
	});

	it('omits the status query when no status filter is set', async () => {
		const { context, requestOAuth2 } = createExecuteContext({ operation: 'getPersonalTasks', status: '' });
		requestOAuth2.mockResolvedValue({ status: { code: 200 } });

		await node.execute.call(context);

		expect(requestOAuth2.mock.calls[0][1].qs).toBeUndefined();
	});
});
