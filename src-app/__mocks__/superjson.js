module.exports = {
    stringify: jest.fn(obj => JSON.stringify(obj)),
  parse: jest.fn(str => JSON.parse(str)),
  SuperJSON: {
    registerCustom: jest.fn(),
  },
};
