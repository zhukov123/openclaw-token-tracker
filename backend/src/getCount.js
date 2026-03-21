const { DynamoDBClient, GetItemCommand } = require("@aws-sdk/client-dynamodb");

const client = new DynamoDBClient({});
const TABLE = process.env.TOKEN_TABLE;
const API_KEY = process.env.API_KEY;
const USER_ID = "default";

// Helper to get current UTC day (YYYY-MM-DD)
function getCurrentUTCDate() {
  return new Date().toISOString().split('T')[0];
}

exports.handler = async (event) => {
  const key = event.headers?.["x-api-key"] || event.headers?.["X-Api-Key"];
  if (key !== API_KEY) {
    return { statusCode: 401, body: JSON.stringify({ error: "Unauthorized" }) };
  }

  const queryParams = new URLSearchParams(event.queryStringParameters || "");
  const rawParam = queryParams.get("raw") === "true";

  // Get current UTC day
  const today = getCurrentUTCDate();

  let result;
  if (rawParam) {
    // Raw mode: return all-time cumulative totals (ignores day field)
    result = await client.send(new GetItemCommand({
      TableName: TABLE,
      Key: { userId: { S: USER_ID } },
    }));
  } else {
    // Default mode: only fetch if the item's day matches current day
    const response = await client.send(new GetItemCommand({
      TableName: TABLE,
      Key: { userId: { S: USER_ID } },
      ConditionalExpression: "attribute_exists(#day) && #day = :today",
      ExpressionAttributeNames: {
        "#day": "day",
      },
      ExpressionAttributeValues: {
        ":today": { S: today },
      },
    }));

    // If item doesn't exist or conditional failed, return zeroed response
    if (!response.Item || !response.Item.day) {
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          totalTokens: 0, 
          inputTokens: 0, 
          outputTokens: 0, 
          lastUpdated: null, 
          day: today 
        }),
      };
    }
    
    result = response;
  }

  const attrs = result.Item || {};
  
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      totalTokens: Number(attrs.totalTokens?.N || 0),
      inputTokens: Number(attrs.inputTokens?.N || 0),
      outputTokens: Number(attrs.outputTokens?.N || 0),
      lastUpdated: attrs.lastUpdated ? Number(attrs.lastUpdated.N) : null,
      day: String(attrs.day ? attrs.day.S : today),
    }),
  };
};
