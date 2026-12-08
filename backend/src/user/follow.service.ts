import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from '../schemas/user.schema';

@Injectable()
export class FollowService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  async setFollowing(
    followerUsername: string,
    targetUsername: string,
    following: boolean,
  ) {
    if (!/^[a-zA-Z0-9_-]{3,30}$/.test(targetUsername)) {
      throw new BadRequestException('Enter a valid username.');
    }
    if (followerUsername === targetUsername) {
      throw new BadRequestException('You cannot follow yourself.');
    }

    const [follower, target] = await Promise.all([
      this.userModel.findOne({ username: followerUsername }).select('blockedUsers following'),
      this.userModel.findOne({ username: targetUsername }).select('blockedUsers'),
    ]);

    if (!follower) throw new UnauthorizedException('Authenticated user was not found.');
    if (!target) throw new NotFoundException('User not found.');
    if (following && (
      follower.blockedUsers?.includes(targetUsername) ||
      target.blockedUsers?.includes(followerUsername)
    )) {
      throw new ForbiddenException('You cannot follow a user who is blocked.');
    }

    await this.userModel.updateOne(
      { _id: follower._id },
      following
        ? { $addToSet: { following: targetUsername } }
        : { $pull: { following: targetUsername } },
    );

    const [updatedFollower, followersCount] = await Promise.all([
      this.userModel.findById(follower._id).select('following').lean(),
      this.userModel.countDocuments({ following: targetUsername }),
    ]);

    return {
      isFollowing: following,
      followersCount,
      followingCount: updatedFollower?.following?.length ?? 0,
    };
  }

  async getFollowing(username: string) {
    const user = await this.userModel.findOne({ username }).select('following').lean();
    if (!user) throw new UnauthorizedException('Authenticated user was not found.');
    const usernames = user.following || [];
    if (usernames.length === 0) return { users: [] };

    const users = await this.userModel
      .find({ username: { $in: usernames } })
      .select('username displayName avatar')
      .lean();
    const usersByUsername = new Map(users.map((item) => [item.username, item]));

    return {
      users: usernames.flatMap((followingUsername) => {
        const followedUser = usersByUsername.get(followingUsername);
        return followedUser ? [followedUser] : [];
      }),
    };
  }
}
