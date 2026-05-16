const { DynamoDBClient, GetItemCommand } = require("@aws-sdk/client-dynamodb");

const client = new DynamoDBClient({});
const TABLE = process.env.TOKEN_TABLE;
const API_KEY = process.env.API_KEY;
const DAY_TIME_ZONE = process.env.DAY_TIME_ZONE || "UTC";
const USER_ID = "default";

function currentDay() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: DAY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

function response(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

exports.handler = async (event) => {
  const key = event.headers?.["x-api-key"] || event.headers?.["X-Api-Key"];
  if (key !== API_KEY) {
    return response(401, { error: "Unauthorized" });
  }

  const queryParams = event.queryStringParameters || {};
  const day = queryParams.day || currentDay();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return response(400, { error: "Invalid day format. Use YYYY-MM-DD" });
  }

  const result = await client.send(new GetItemCommand({
    TableName: TABLE,
    Key: { userId: { S: USER_ID }, day: { S: day } },
  }));

  const attrs = result.Item || {};

  return response(200, {
    totalTokens: Number(attrs.totalTokens?.N || 0),
    inputTokens: Number(attrs.inputTokens?.N || 0),
    outputTokens: Number(attrs.outputTokens?.N || 0),
    lastUpdated: attrs.lastUpdated ? Number(attrs.lastUpdated.N) : null,
    day,
  });
};
