import {
  Injectable,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { UserRole, Prisma } from '@prisma/client';

export interface JwtPayload {
  sub: string; // userId
  email: string;
  role: UserRole;
  restaurantId?: string;
  driverId?: string;
}

export interface AuthResponse {
  access_token: string;
  role: UserRole;
  userId: string;
  restaurantId?: string;
  driverId?: string;
}

@Injectable()
export class AuthService {
  private readonly SALT_ROUNDS = 10;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResponse> {
    // Check if user already exists
    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    // Hash password
    const passwordHash = await bcrypt.hash(dto.password, this.SALT_ROUNDS);

    // Create user
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
        role: dto.role,
      },
    });

    let driverId: string | undefined;
    let restaurantId: string | undefined;

    // If registering as driver or rider, create driver/rider profile
    if (dto.role === UserRole.DRIVER || dto.role === UserRole.RIDER) {
      const driver = await this.prisma.driver.create({
        data: {
          userId: user.id,
          vehicleInfo: dto.vehicleInfo as Prisma.InputJsonValue | undefined,
        },
      });
      driverId = driver.id;
    }

    // If registering as restaurant, create restaurant profile
    if (dto.role === UserRole.RESTAURANT) {
      const restInfo = dto.restaurantInfo || {
        name: `${dto.email.split('@')[0]}'s Kitchen`,
        address: 'Downtown Hub, 1st Ave',
        lat: -1.944,
        lon: 30.061,
        phone: '+250788000000',
      };
      const restaurant = await this.prisma.restaurant.create({
        data: {
          userId: user.id,
          name: restInfo.name,
          address: restInfo.address,
          lat: restInfo.lat,
          lon: restInfo.lon,
          phone: restInfo.phone,
        },
      });
      restaurantId = restaurant.id;
    }

    // Generate JWT
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      restaurantId,
      driverId,
    };

    return {
      access_token: this.jwtService.sign(payload),
      role: user.role,
      userId: user.id,
      restaurantId,
      driverId,
    };
  }

  async login(dto: LoginDto): Promise<AuthResponse> {
    // Find user
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: {
        driver: true,
        restaurant: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(dto.password, user.passwordHash);

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const driverId = user.driver?.id;
    const restaurantId = user.restaurant?.id;

    // Generate JWT
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      restaurantId,
      driverId,
    };

    return {
      access_token: this.jwtService.sign(payload),
      role: user.role,
      userId: user.id,
      restaurantId,
      driverId,
    };
  }

  async validateUser(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      include: { driver: true, restaurant: true },
    });
  }

  verifyToken(token: string): JwtPayload {
    try {
      return this.jwtService.verify<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Invalid token');
    }
  }
}
