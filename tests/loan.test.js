import request from "supertest";
import app from "../server/index";

describe("Loan API Testing", () => {

  let token;
  let groupId = "G" + Date.now();

  beforeAll(async () => {
    const res = await request(app)
      .post("/api/auth/register/president")
      .send({
        name: "Loan User",
        phone: "9" + Date.now().toString().slice(0, 9),
        password: "Test@1234",
        village: "TestVillage",
        groupId,
        groupName: "LoanGroup"
      });

    token = res.body.token;
  });

  it("should apply for a loan", async () => {
    const res = await request(app)
      .post(`/api/groups/${groupId}/loans`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        amount: 1000,
        duration: 6
      });

    expect(res.statusCode).toBe(201);
  });

});