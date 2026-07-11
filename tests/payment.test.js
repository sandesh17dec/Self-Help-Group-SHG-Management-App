import request from "supertest";
import app from "../server/index";

describe("Payment API Testing", () => {

  let token;
  let groupId = "G" + Date.now();

  beforeAll(async () => {
    const res = await request(app)
      .post("/api/auth/register/president")
      .send({
        name: "President",
        phone: "9" + Math.floor(Math.random()*1000000000),
        password: "Test@1234",
        village: "Village",
        groupId,
        groupName: "TestGroup"
      });

    token = res.body.token;
  });

  it("should create a payment", async () => {
    const res = await request(app)
      .post(`/api/groups/${groupId}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        amount: 100,
        mode: "cash"
      });

    expect(res.statusCode).toBe(201);
  });

});