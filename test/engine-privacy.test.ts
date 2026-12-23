import assert from 'node:assert/strict';
import test from 'node:test';
import { personalDetail } from '../src/engine/privacy.ts';

test('mobile, landline and identity numbers in common national formats are refused', () => {
  for (const value of [
    'call 07700 900123', '07700 900 123', '07700-900123', 'ring 01632 960983', 'ring 0412 345 678', '0412-345-678',
    '(02) 9876 5432', '02 9876 5432', '06 12 34 56 78', '06.12.34.56.78',
  ]) {
    assert.equal(personalDetail(value, undefined), 'a phone number', value);
  }
  assert.equal(personalDetail('SSN 123-45-6789', undefined), 'a government identity number');
});

test('lettered house numbers, PO boxes and European street forms are refused', () => {
  for (const value of [
    '221B Baker Street', 'deliver to 12a Elm Rd', 'PO Box 123', 'P.O. Box 7', 'Post Office Box 90', 'Postfach 1234',
    'Hauptstraße 5', 'hauptstrasse 5a', 'Hauptstr. 5', 'Berliner Straße 12', 'Gartenweg 4', 'Lindenallee 2',
    'Karl-Marx-Allee 90', '5 rue de la Paix', '12 bis, rue Victor Hugo', '8 impasse des Lilas', '3 place de la Gare',
    'Piazza Navona 3', 'Viale dei Mille 5', 'Via dei Condotti 12', 'Calle Mayor 5', 'calle de Alcalá 42', 'Avenida de la Constitución, 12',
  ]) {
    assert.equal(personalDetail(value, undefined), 'a street address', value);
  }
});

test('product names and part numbers that resemble those forms still pass', () => {
  for (const value of [
    'Martin D-28', 'Bosch 0 986 452 041', 'Bachmann 04-12345-600', 'Lego 112-0170-01', 'Sony 3D Street Art kit',
    'Canon 5D Street Photography guide', 'Poster Piazza del Duomo 50 cm', 'Gasket 123-45-6789A', 'Connect via Bluetooth 5', 'Starbucks via Instant 8 pack', 'Petzl Via Ferrata Set',
    'PO-33 Pocket Operator', 'P.O. Box Guitar amp 3', 'Strasse 200 wheel', 'Calle Mayor Vinyl 180g', '1 Place Mat Set of 6',
  ]) {
    assert.equal(personalDetail(value, undefined), null, value);
  }
});

test('UK geographic numbers are refused however they are grouped', () => {
  for (const value of [
    '0161 496 0000', '(0161) 496 0000', '0113 496 0000', '0131-496-0123', '020 7946 0000', '0207 946 0958', '(01632) 960983',
  ]) {
    assert.equal(personalDetail(value, undefined), 'a phone number', value);
  }
});

test('wheel sizes, drive names and one perfume named after its shop are product terms, not addresses', () => {
  for (const value of [
    'Mavic 700c Aksium Road wheel', 'Shimano 700c Clincher Road Wheelset', 'Vittoria 700c Corsa road tyre',
    'Anker 2C USB flash drive', 'Verbatim 2A USB flash drive', 'Vic Firth 5B Jazz drive sticks',
    'Chanel Les Exclusifs 31 Rue Cambon 75 ml', 'Chanel 31 Rue Cambon Eau de Parfum', 'Samsung 2C USB Drive', 'LG 3A Blu-ray Drive',
  ]) {
    assert.equal(personalDetail(value, undefined), null, value);
  }
  for (const value of [
    '700c Aksium Road', '12a Abbey Road, wheel', '2C Harbour Drive', '31 rue Cambon', '31 Rue Cambon 75001 Paris',
    '31 rue Cambon, 75 ml', '5 rue de la Paix 75 ml', '5 rue Monge Paris 50 ml', '12 Rue Cambon 75 ml', '31 Rue Cambon, Paris 75001', '31 Rue Cambon - 75001', '12a Ray Drive', '4b Sugar Ray Drive', '2C Harbour USB Lane', 'deliver to 5 rue Monge and add a 75 ml sample',
  ]) {
    assert.equal(personalDetail(value, undefined), 'a street address', value);
  }
});
