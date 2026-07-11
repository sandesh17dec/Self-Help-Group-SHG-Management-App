const request = require("supertest");
const app = require("../server/index").default;

describe("Auth API Testing", () => {
  it("should register a president user", async () => {
    const res = await request(app)
      .post("/api/auth/register/president")
      .send({
        name: "Test User",
        phone: "9" + Date.now().toString().slice(0, 9),
        password: "Test@1234",
        village: "TestVillage",
        groupId: "G" + Date.now(),
        groupName: "Test Group"
      });

    expect(res.statusCode).toBe(201);
  });
});